package local.frontdesk;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

/** Turns a message from the PC into a notification. */
final class Notes {
    static final int LINK = 1;

    static NotificationManager man(Context c) { return c.getSystemService(NotificationManager.class); }

    static void channels(Context c) {
        add(c, "needs", "Needs you", "An agent asks something", NotificationManager.IMPORTANCE_HIGH);
        add(c, "say", "Dispatcher", "The dispatcher writes to you", NotificationManager.IMPORTANCE_HIGH);
        add(c, "done", "Finished", "An agent finished a card", NotificationManager.IMPORTANCE_DEFAULT);
        add(c, "night", "Night report", "What the night shift did", NotificationManager.IMPORTANCE_DEFAULT);
        add(c, "link", "Connection", "Shows that the app listens to your PC", NotificationManager.IMPORTANCE_MIN);
    }

    private static void add(Context c, String id, String name, String what, int how) {
        NotificationChannel n = new NotificationChannel(id, name, how);
        n.setDescription(what);
        if (id.equals("link")) n.setShowBadge(false);
        man(c).createNotificationChannel(n);
    }

    static int id(String key) { return 100 + (key.hashCode() & 0xffffff); }

    static PendingIntent open(Context c, String card) {
        Intent i = new Intent(c, Main.class).setAction("open:" + card).putExtra("card", card).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, id("o" + card), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static PendingIntent act(Context c, String key, JSONObject body, String path, int nid, boolean typed) {
        Intent i = new Intent(c, Reply.class).setAction(key).putExtra("path", path).putExtra("body", body.toString()).putExtra("nid", nid);
        return PendingIntent.getBroadcast(c, id(key), i, (typed ? PendingIntent.FLAG_MUTABLE : PendingIntent.FLAG_IMMUTABLE) | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static void show(Context c, JSONObject d) throws Exception {
        String kind = d.optString("kind"), card = d.optString("card"), text = d.optString("text");
        if (kind.equals("clear")) { man(c).cancel(id(card)); return; }
        if (Main.visible && !d.optBoolean("always")) return; // the app is open and shows it itself; a message sent on purpose always rings
        boolean needs = kind.equals("needs"), say = kind.equals("say");
        int nid = say ? id("say") : id(card.isEmpty() ? kind : card);
        String under = d.optString("project");
        if (!d.optString("job").isEmpty()) under += (under.isEmpty() ? "" : ": ") + d.optString("job");
        Icon bell = Icon.createWithResource(c, R.drawable.bell);
        Notification.Builder b = new Notification.Builder(c, needs || say || kind.equals("night") ? kind : "done")
            .setSmallIcon(bell).setColor(needs ? 0xfff3994f : 0xff62cf92).setContentTitle(d.optString("title")).setContentText(text)
            .setContentIntent(open(c, card)).setAutoCancel(true).setShowWhen(true).setWhen((long) (d.optDouble("at") * 1000))
            .setCategory(needs || say ? Notification.CATEGORY_MESSAGE : Notification.CATEGORY_STATUS)
            .setStyle(new Notification.BigTextStyle().bigText(text));
        if (!under.isEmpty()) b.setSubText(under);
        if (d.optBoolean("quiet")) b.setGroup("quiet" + nid).setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY);
        if (needs) {
            JSONArray o = d.optJSONArray("options");
            for (int i = 0; o != null && i < o.length() && i < 2; i++) {
                JSONObject body = new JSONObject().put("id", card).put("do", "say").put("kind", "answer").put("text", o.getString(i)).put("who", "");
                b.addAction(new Notification.Action.Builder(bell, o.getString(i), act(c, "a" + card + i, body, "/api/card", nid, false)).build());
            }
            typed(c, b, bell, "r" + card, new JSONObject().put("id", card).put("do", "say").put("kind", "answer").put("who", ""), "/api/card", nid);
        } else if (say) {
            JSONArray o = d.optJSONArray("answers");
            if (o != null) for (int i = 0; i < o.length() && i < 3; i++)
                b.addAction(new Notification.Action.Builder(bell, o.getJSONObject(i).getString("name"),
                    act(c, "q" + i, new JSONObject().put("id", o.getJSONObject(i).getString("id")), "/api/answer", nid, false)).build());
            else typed(c, b, bell, "say", new JSONObject(), "/api/say", nid);
        } else if (!d.optString("pic").isEmpty()) {
            Bitmap p = picture(c, "/proof?f=" + d.optString("pic"));
            if (p != null) b.setLargeIcon(p).setStyle(new Notification.BigPictureStyle().bigPicture(p).bigLargeIcon((Bitmap) null).setSummaryText(text));
        }
        man(c).notify(nid, b.build());
    }

    private static void typed(Context c, Notification.Builder b, Icon icon, String key, JSONObject body, String path, int nid) {
        b.addAction(new Notification.Action.Builder(icon, "Reply", act(c, key, body, path, nid, true))
            .addRemoteInput(new RemoteInput.Builder("text").setLabel("Your answer").build()).setAllowGeneratedReplies(false).build());
    }

    static void sent(Context c, int nid, String title, String text) {
        man(c).notify(nid, new Notification.Builder(c, "done").setSmallIcon(R.drawable.bell).setContentTitle(title).setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text)).setOnlyAlertOnce(true).setTimeoutAfter(title.equals("Sent") ? 2500 : 0).setAutoCancel(true).setContentIntent(open(c, "")).build());
    }

    private static Bitmap picture(Context c, String path) {
        try {
            HttpsURLConnection u = Net.open(c, "GET", path, null, null, 15000);
            if (u.getResponseCode() != 200 || u.getContentLength() > 12000000) return null;
            byte[] b = Net.bytes(u.getInputStream());
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(b, 0, b.length, o);
            o.inSampleSize = Math.max(1, Math.max(o.outWidth, o.outHeight) / 900);
            o.inJustDecodeBounds = false;
            return BitmapFactory.decodeByteArray(b, 0, b.length, o);
        } catch (Exception e) { return null; }
    }
}
