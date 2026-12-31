package local.frontdesk;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.IBinder;
import android.os.PowerManager;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Holds one quiet connection to the PC and shows what comes in. Sleeps while nothing happens. */
public final class Link extends Service {
    private static final Object BELL = new Object();
    private static volatile Link one;
    private volatile boolean run = true;
    private volatile HttpsURLConnection now;
    private volatile long heard;
    private String said = "";
    private ConnectivityManager.NetworkCallback net;

    static void start(Context c) {
        if (!Net.paired(c)) return;
        try {
            c.startForegroundService(new Intent(c, Link.class));
        } catch (RuntimeException e) { /* Android does not allow it right now; the next look or opening the app does */ }
    }

    static void stop(Context c) { c.stopService(new Intent(c, Link.class)); }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public void onCreate() {
        one = this;
        Notes.channels(this);
        state("Listening to your PC");
        net = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { again(); }
        };
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(net);
        new Thread(this::loop, "link").start();
    }

    @Override public int onStartCommand(Intent i, int f, int id) {
        state(said);
        if (heard > 0 && System.currentTimeMillis() - heard > 240000) again();
        else synchronized (BELL) { BELL.notifyAll(); }
        PendingIntent p = PendingIntent.getBroadcast(this, 7, new Intent(this, Wake.class).setAction("look"), PendingIntent.FLAG_IMMUTABLE);
        getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + 15 * 60000, p);
        return START_STICKY;
    }

    @Override public void onDestroy() {
        run = false;
        one = null;
        getSystemService(ConnectivityManager.class).unregisterNetworkCallback(net);
        getSystemService(AlarmManager.class).cancel(PendingIntent.getBroadcast(this, 7, new Intent(this, Wake.class).setAction("look"), PendingIntent.FLAG_IMMUTABLE));
        again();
    }

    /** The network changed or the line is silent: drop it and connect afresh. */
    private void again() {
        final HttpsURLConnection u = now;
        if (u != null) new Thread(u::disconnect).start();
        synchronized (BELL) { BELL.notifyAll(); }
    }

    private void state(String s) {
        if (s.isEmpty()) s = "Listening to your PC";
        said = s;
        Notification n = new Notification.Builder(this, "link").setSmallIcon(R.drawable.bell).setContentTitle(s).setOngoing(true).setShowWhen(false)
            .setContentIntent(Notes.open(this, "")).build();
        startForeground(Notes.LINK, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
    }

    private void loop() {
        PowerManager.WakeLock w = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "frontdesk:message");
        w.setReferenceCounted(false);
        int fails = 0;
        while (run) {
            try {
                w.acquire(30000);
                HttpsURLConnection u = Net.open(this, "GET", "/events?since=" + Net.prefs(this).getInt("n", 0), null, null, 230000);
                now = u;
                if (u.getResponseCode() == 401) throw new Net.Refused("This phone was removed on the PC");
                if (u.getResponseCode() != 200) throw new java.io.IOException();
                if (!said.startsWith("Listening")) state("Listening to your PC");
                BufferedReader r = new BufferedReader(new InputStreamReader(u.getInputStream(), "UTF-8"));
                for (String s; run && (s = r.readLine()) != null; ) {
                    heard = System.currentTimeMillis();
                    fails = 0;
                    if (!s.isEmpty()) {
                        w.acquire(30000);
                        JSONObject d = new JSONObject(s);
                        try { Notes.show(this, d); } catch (Exception e) { /* one odd message must not stop the others */ }
                        Net.prefs(this).edit().putInt("n", d.optInt("n")).apply();
                    }
                    w.release();
                }
            } catch (Net.Refused e) {
                Net.prefs(this).edit().remove("token").commit();
                stopSelf();
                return;
            } catch (Exception e) { /* out of reach: wait below */ }
            HttpsURLConnection u = now;
            now = null;
            if (u != null) u.disconnect();
            if (w.isHeld()) w.release();
            if (!run) return;
            if (++fails == 3) state("Your PC cannot be reached");
            synchronized (BELL) {
                try { BELL.wait(fails < 3 ? 4000 : fails < 8 ? 30000 : 300000); } catch (InterruptedException e) { return; }
            }
        }
    }
}
