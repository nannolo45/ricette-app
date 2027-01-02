package io.github.nannolo45.ricette;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SharedPlugin.class); // what Everyday on this phone may read, and the other way round (js/neighbours.js)
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        String shared = sharedText(getIntent());
        // Opened by "Share → Ricette": start the app with ?text=…, which the app reads like the web share target.
        if (shared != null && bridge != null) {
            bridge.getWebView().loadUrl(bridge.getLocalUrl() + "/?text=" + Uri.encode(shared));
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String shared = sharedText(intent);
        if (shared == null || bridge == null) return;
        // Already open: hand the link to the running app (no reload, nothing typed is lost).
        WebView web = bridge.getWebView();
        String js = "window.ricetteShare ? window.ricetteShare(" + JSONObject.quote(shared) + ") : location.assign('/?text=' + encodeURIComponent(" + JSONObject.quote(shared) + "))";
        web.post(() -> web.evaluateJavascript(js, null));
    }

    private static String sharedText(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        return text == null ? null : text.toString();
    }
}
