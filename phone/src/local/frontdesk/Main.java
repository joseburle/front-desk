package local.frontdesk;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Base64;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** The screen. Its pages are inside the app; everything they need from the PC goes through Net. */
public final class Main extends Activity {
    static volatile boolean visible;
    static final String HOME = "https://app.frontdesk.invalid/";
    private WebView web;
    private boolean ready;
    private String pending = "";
    private final ExecutorService jobs = Executors.newCachedThreadPool();
    private volatile HttpsURLConnection stream;
    private volatile int round;
    private PermissionRequest mic;

    @SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        Notes.channels(this);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundResource(R.color.back);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.back));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(web);
        setContentView(root);
        getWindow().setDecorFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener((v, in) -> {
            android.graphics.Insets s = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(s.left, s.top, s.right, s.bottom);
            js("typing(" + in.isVisible(WindowInsets.Type.ime()) + ")");
            return WindowInsets.CONSUMED;
        });
        bars();
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setTextZoom(Math.round(100 * getResources().getConfiguration().fontScale));
        web.addJavascriptInterface(new Bridge(), "Phone");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return serve(r); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (u.toString().startsWith(HOME)) return false;
                if (r.hasGesture() && ("https".equals(u.getScheme()) || "http".equals(u.getScheme()))) startActivity(new Intent(Intent.ACTION_VIEW, u));
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest r) {
                runOnUiThread(() -> {
                    if (!r.getOrigin().toString().startsWith("https://app.frontdesk.invalid")) { r.deny(); return; }
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) r.grant(new String[] {PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    else { mic = r; requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, 2); }
                });
            }
        });
        web.loadUrl(HOME);
        take(getIntent());
    }

    private void bars() {
        boolean dark = (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        int m = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : m, m);
    }

    @Override public void onConfigurationChanged(android.content.res.Configuration c) {
        super.onConfigurationChanged(c);
        ((View) web.getParent()).setBackgroundResource(R.color.back);
        web.setBackgroundColor(getColor(R.color.back));
        bars();
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); take(i); }

    private void take(Intent i) {
        if (i == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        Uri u = i.getData();
        if (Intent.ACTION_VIEW.equals(i.getAction()) && u != null && "pair".equals(u.getHost())) {
            final String c = u.getQueryParameter("c"), f = u.getQueryParameter("f"), h = u.getQueryParameter("h");
            if (c != null && c.equals(Net.prefs(this).getString("used", ""))) return;    // Android gives an old link again after an update
            Net.prefs(this).edit().putString("used", c).apply();
            js("pairing()");
            jobs.execute(() -> {
                try {
                    Net.pair(this, c, f, h, Build.MANUFACTURER.substring(0, 1).toUpperCase() + Build.MANUFACTURER.substring(1) + " " + Build.MODEL.replaceFirst("(?i)^" + Build.MANUFACTURER + "\\s*", ""));
                    js("paired()");
                    Link.start(this);
                } catch (Exception e) { js("pairFailed(" + JSONObject.quote(String.valueOf(e.getMessage())) + ")"); }
            });
        } else if (Intent.ACTION_SEND.equals(i.getAction()) && i.getStringExtra(Intent.EXTRA_TEXT) != null) {
            js("shared(" + JSONObject.quote(i.getStringExtra(Intent.EXTRA_TEXT)) + ")");
        } else if (i.hasExtra("card")) {
            js("goTo(" + JSONObject.quote(i.getStringExtra("card")) + ")");
        }
    }

    /** Runs a line in the page, or keeps it until the page is there. */
    private void js(String s) {
        runOnUiThread(() -> {
            if (ready) web.evaluateJavascript(s, null);
            else pending += s + ";";
        });
    }

    @Override protected void onStart() { super.onStart(); visible = true; Notes.man(this).cancel(Notes.id("say")); Link.start(this); listen(); js("shown(true)"); }

    @Override protected void onStop() {
        super.onStop();
        visible = false;
        round++;
        HttpsURLConnection u = stream;
        if (u != null) jobs.execute(u::disconnect);
        js("shown(false)");
    }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        web.evaluateJavascript("back()", r -> { if (!"true".equals(r)) moveTaskToBack(true); });
    }

    @Override public void onRequestPermissionsResult(int code, String[] p, int[] g) {
        boolean ok = g.length > 0 && g[0] == PackageManager.PERMISSION_GRANTED;
        if (code == 2 && mic != null) {
            if (ok) mic.grant(new String[] {PermissionRequest.RESOURCE_AUDIO_CAPTURE}); else mic.deny();
            mic = null;
        } else js("state()");
    }

    /** The live state of the window, while the app is open. */
    private void listen() {
        if (!Net.paired(this)) return;
        final int me = ++round;
        jobs.execute(() -> {
            while (me == round) {
                try {
                    HttpsURLConnection u = Net.open(this, "GET", "/api/stream", null, null, 40000);
                    stream = u;
                    if (u.getResponseCode() != 200) throw new IOException(Net.text(u));
                    js("line(true)");
                    BufferedReader r = new BufferedReader(new InputStreamReader(u.getInputStream(), "UTF-8"));
                    String kind = "message";
                    for (String s; me == round && (s = r.readLine()) != null; ) {
                        if (s.startsWith("event: ")) kind = s.substring(7);
                        else if (s.startsWith("data: ")) js("got(" + JSONObject.quote(kind) + "," + s.substring(6) + ")");
                        else if (s.isEmpty()) kind = "message";
                    }
                } catch (Net.Refused e) {
                    js("unpaired()");
                    return;
                } catch (Exception e) { /* tried again below */ }
                if (me != round) return;
                js("line(false)");
                try { Thread.sleep(2500); } catch (InterruptedException e) { return; }
            }
        });
    }

    private WebResourceResponse serve(WebResourceRequest r) {
        Uri u = r.getUrl();
        if (!u.toString().startsWith(HOME)) return new WebResourceResponse("text/plain", "utf-8", 404, "No", null, new ByteArrayInputStream(new byte[0]));
        String p = u.getPath();
        try {
            if (p.equals("/proof") || p.equals("/thumb")) {
                HttpsURLConnection c = Net.open(this, "GET", p + "?" + u.getEncodedQuery(), null, null, 60000);
                int code = c.getResponseCode();
                String kind = String.valueOf(c.getContentType());
                InputStream in = code < 400 ? c.getInputStream() : new ByteArrayInputStream(new byte[0]);
                java.util.Map<String, String> h = new java.util.HashMap<>();
                h.put("Cache-Control", "private, max-age=600");
                return new WebResourceResponse(kind.split(";")[0], "utf-8", code < 400 ? 200 : 404, code < 400 ? "OK" : "No", h, in);
            }
            String f = p.equals("/") ? "index.html" : p.substring(1);
            return new WebResourceResponse(f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : "text/html", "utf-8", getAssets().open(f));
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "No", null, new ByteArrayInputStream(new byte[0]));
        }
    }

    /** What the pages may ask the phone for. Only the pages inside the app are ever loaded here. */
    final class Bridge {
        @JavascriptInterface public void ready() {
            runOnUiThread(() -> { ready = true; String p = pending; pending = ""; if (!p.isEmpty()) web.evaluateJavascript(p, null); });
        }

        @JavascriptInterface public String state() {
            try {
                return new JSONObject().put("paired", Net.paired(Main.this)).put("pc", Net.prefs(Main.this).getString("pc", ""))
                    .put("away", Net.prefs(Main.this).getBoolean("away", false))
                    .put("notes", Notes.man(Main.this).areNotificationsEnabled())
                    .put("battery", getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName()))
                    .put("version", getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode()).toString();
            } catch (Exception e) { return "{}"; }
        }

        @JavascriptInterface public void call(final int id, final String method, final String path, final String body, final boolean audio) {
            jobs.execute(() -> {
                String out;
                boolean ok = false;
                try {
                    byte[] b = body == null ? null : audio ? Base64.decode(body, Base64.DEFAULT) : body.getBytes("UTF-8");
                    HttpsURLConnection u = Net.open(Main.this, method, path, b, audio ? "application/octet-stream" : "application/json", 480000);
                    out = Net.text(u);
                    ok = u.getResponseCode() < 400;
                    new org.json.JSONTokener(out).nextValue();
                } catch (Net.Refused e) {
                    js("unpaired()");
                    return;
                } catch (Exception e) {
                    ok = false;
                    out = "{\"error\":" + JSONObject.quote(e instanceof IOException ? "Your PC cannot be reached" : "That did not work") + "}";
                }
                js("answer(" + id + "," + ok + "," + out + ")");
            });
        }

        @JavascriptInterface public void live() { runOnUiThread(Main.this::listen); }

        @JavascriptInterface public void tick() { runOnUiThread(() -> web.performHapticFeedback(HapticFeedbackConstants.CONFIRM)); }

        @JavascriptInterface public void askNotes() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                    && !Net.prefs(Main.this).getBoolean("asked", false)) {
                    Net.prefs(Main.this).edit().putBoolean("asked", true).apply();
                    requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1);
                } else startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
            });
        }

        @SuppressLint("BatteryLife")
        @JavascriptInterface public void askBattery() {
            runOnUiThread(() -> startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))));
        }

        @JavascriptInterface public void forget() {
            Net.prefs(Main.this).edit().clear().commit();
            Net.good = "";
            Link.stop(Main.this);
            js("unpaired()");
        }

        /** A newer app lies on the PC: fetch it over the same connection; Android asks before it installs. */
        @JavascriptInterface public void update() {
            jobs.execute(() -> {
                try {
                    HttpsURLConnection u = Net.open(Main.this, "GET", "/apk", null, null, 60000);
                    if (u.getResponseCode() != 200) throw new IOException("The PC has no app file");
                    PackageInstaller pi = getPackageManager().getPackageInstaller();
                    PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                    sp.setAppPackageName(getPackageName());
                    int id = pi.createSession(sp);
                    try (PackageInstaller.Session s = pi.openSession(id)) {
                        try (OutputStream o = s.openWrite("app", 0, u.getContentLength()); InputStream in = u.getInputStream()) {
                            byte[] b = new byte[65536];
                            for (int n; (n = in.read(b)) > 0; ) o.write(b, 0, n);
                            s.fsync(o);
                        }
                        s.commit(PendingIntent.getActivity(Main.this, 9, new Intent(Main.this, Main.class).setAction("installed"), PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT).getIntentSender());
                    }
                } catch (Exception e) { js("say(" + JSONObject.quote("Update failed: " + e.getMessage()) + ")"); }
            });
        }
    }

    @Override protected void onResume() {
        super.onResume();
        Intent i = getIntent();
        if (i != null && "installed".equals(i.getAction()) && i.getIntExtra(PackageInstaller.EXTRA_STATUS, 99) == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
            setIntent(new Intent());
            if (ask != null) startActivity(ask);
        }
        js("state()");
    }

    @Override protected void onDestroy() { round++; jobs.shutdown(); web.destroy(); super.onDestroy(); }
}
