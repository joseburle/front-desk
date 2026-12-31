package local.frontdesk;

import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import org.json.JSONObject;

/** An answer typed or tapped in a notification. */
public final class Reply extends BroadcastReceiver {
    @Override public void onReceive(final Context c, final Intent i) {
        final int nid = i.getIntExtra("nid", 0);
        Bundle in = RemoteInput.getResultsFromIntent(i);
        final String typed = in == null || in.getCharSequence("text") == null ? null : in.getCharSequence("text").toString().trim();
        if (in != null && (typed == null || typed.isEmpty())) return;
        final PendingResult r = goAsync();
        new Thread(() -> {
            try {
                JSONObject d = new JSONObject(i.getStringExtra("body"));
                if (typed != null) d.put("text", typed);
                Net.post(c, i.getStringExtra("path"), d);
                Notes.sent(c, nid, "Sent", d.optString("text"));
            } catch (Exception e) {
                Notes.sent(c, nid, "Not sent", (typed == null ? "" : typed + "\n\n") + e.getMessage());
            }
            r.finish();
        }).start();
    }
}
