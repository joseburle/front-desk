package local.frontdesk;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import org.json.JSONArray;
import org.json.JSONObject;

/** The connection to the user's PC. It trusts one certificate only, the one whose fingerprint came with the QR code. */
final class Net {
    static final int PORT = 8942;
    private static SSLSocketFactory factory;
    private static String made = "";
    static volatile String good = "";

    static final class Refused extends IOException {
        Refused(String s) { super(s); }
    }

    static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences("link", Context.MODE_PRIVATE);
    }

    static boolean paired(Context c) {
        return !prefs(c).getString("token", "").isEmpty();
    }

    private static synchronized SSLSocketFactory only(final String print) throws IOException {
        if (factory != null && made.equals(print)) return factory;
        try {
            SSLContext s = SSLContext.getInstance("TLS");
            s.init(null, new TrustManager[] {new X509TrustManager() {
                public void checkClientTrusted(X509Certificate[] c, String a) throws CertificateException { throw new CertificateException(); }
                public void checkServerTrusted(X509Certificate[] c, String a) throws CertificateException {
                    try {
                        byte[] h = MessageDigest.getInstance("SHA-256").digest(c[0].getEncoded());
                        byte[] w = Base64.decode(print, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
                        if (w.length != 32 || !MessageDigest.isEqual(h, w)) throw new CertificateException("not your PC");
                    } catch (java.security.NoSuchAlgorithmException | IllegalArgumentException e) {
                        throw new CertificateException(e);
                    }
                }
                public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            }}, null);
            factory = s.getSocketFactory();
            made = print;
            return factory;
        } catch (java.security.GeneralSecurityException e) {
            throw new IOException(e);
        }
    }

    private static HttpsURLConnection to(String host, String print, String token, String method, String path, byte[] body, String kind, int wait) throws IOException {
        HttpsURLConnection u = (HttpsURLConnection) new URL("https://" + host + ":" + PORT + path).openConnection();
        u.setSSLSocketFactory(only(print));
        u.setHostnameVerifier((h, s) -> true); // the certificate itself was already compared
        u.setConnectTimeout(3500);
        u.setReadTimeout(wait);
        u.setUseCaches(false);
        u.setInstanceFollowRedirects(false);
        u.setRequestMethod(method);
        if (token != null) u.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            u.setDoOutput(true);
            u.setFixedLengthStreamingMode(body.length);
            u.setRequestProperty("Content-Type", kind);
        }
        u.connect();
        if (body != null) u.getOutputStream().write(body);
        return u;
    }

    /** Opens a request at the address that worked last, or finds the PC again at the others. */
    static HttpsURLConnection open(Context c, String method, String path, byte[] body, String kind, int wait) throws IOException {
        SharedPreferences p = prefs(c);
        String token = p.getString("token", ""), print = p.getString("print", "");
        if (token.isEmpty()) throw new Refused("not connected");
        if (good.isEmpty()) find(c, "");
        try {
            return to(good, print, token, method, path, body, kind, wait);
        } catch (java.net.ConnectException | java.net.SocketTimeoutException | java.net.UnknownHostException | java.net.NoRouteToHostException e) {
            find(c, good); // the phone moved to another network
            return to(good, print, token, method, path, body, kind, wait);
        }
    }

    private static final Object LOOK = new Object();

    private static void find(Context c, String old) throws IOException {
        synchronized (LOOK) {
            if (!good.equals(old)) return;
            final SharedPreferences p = prefs(c);
            final String token = p.getString("token", ""), print = p.getString("print", "");
            final String[] hosts = p.getString("hosts", "").split(",");
            final java.util.concurrent.LinkedBlockingQueue<String> q = new java.util.concurrent.LinkedBlockingQueue<>();
            for (final String h : hosts) new Thread(() -> {
                String r = "";
                try {
                    HttpsURLConnection u = to(h, print, token, "GET", "/hello", null, null, 5000);
                    int code = u.getResponseCode();
                    if (code == 200) {
                        learn(p, new JSONObject(text(u)));
                        r = h;
                    } else if (code == 401) r = "401";
                    u.disconnect();
                } catch (Exception e) { r = ""; }
                q.add(r);
            }).start();
            good = "";
            try {
                for (String ignored : hosts) {
                    String r = q.poll(10, java.util.concurrent.TimeUnit.SECONDS);
                    if ("401".equals(r)) throw new Refused("This phone was removed on the PC");
                    if (r != null && !r.isEmpty()) { good = r; return; }
                }
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            throw new java.net.ConnectException("Your PC cannot be reached");
        }
    }

    static void learn(SharedPreferences p, JSONObject d) {
        JSONArray a = d.optJSONArray("hosts");
        SharedPreferences.Editor e = p.edit().putString("pc", d.optString("pc")).putBoolean("away", d.optBoolean("away"));
        if (a != null && a.length() > 0) {
            StringBuilder s = new StringBuilder();
            for (int i = 0; i < a.length(); i++) s.append(i > 0 ? "," : "").append(a.optString(i));
            e.putString("hosts", s.toString());
        }
        e.apply();
    }

    static void pair(Context c, String code, String print, String host, String name) throws Exception {
        if (code == null || print == null || host == null || !host.matches("[A-Za-z0-9.\\-]{1,80}")) throw new IOException("Scan the code on the PC again");
        byte[] b = new JSONObject().put("code", code).put("name", name).toString().getBytes("UTF-8");
        HttpsURLConnection u = to(host, print, null, "POST", "/pair", b, "application/json", 15000);
        if (u.getResponseCode() != 200) throw new IOException("This code is used up. Press Connect a phone on the PC again");
        JSONObject d = new JSONObject(text(u));
        prefs(c).edit().putString("token", d.getString("token")).putString("print", print).putInt("n", d.optInt("n")).commit();
        learn(prefs(c), d);
        good = host;
    }

    static byte[] bytes(InputStream in) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[16384];
        for (int n; (n = in.read(b)) > 0; ) o.write(b, 0, n);
        in.close();
        return o.toByteArray();
    }

    static String text(HttpsURLConnection u) throws IOException {
        InputStream in = u.getResponseCode() < 400 ? u.getInputStream() : u.getErrorStream();
        return in == null ? "{}" : new String(bytes(in), "UTF-8");
    }

    static String post(Context c, String path, JSONObject d) throws IOException {
        HttpsURLConnection u = open(c, "POST", path, d.toString().getBytes("UTF-8"), "application/json", 60000);
        String t = text(u);
        if (u.getResponseCode() >= 400) {
            try { t = new JSONObject(t).optString("error", t); } catch (org.json.JSONException ignored) { }
            throw new IOException(t);
        }
        return t;
    }
}
