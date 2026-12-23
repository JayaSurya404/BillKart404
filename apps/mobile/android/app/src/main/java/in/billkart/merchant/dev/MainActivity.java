package in.billkart.merchant.dev;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle state) {
        if (BuildConfig.DEBUG) registerPlugin(Merchant.class);
        super.onCreate(state);
        if (state == null) handle(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handle(intent);
    }

    private void handle(Intent intent) {
        if (!BuildConfig.DEBUG || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        String link = intent.getDataString();
        for (String route : new String[]{"shops", "account"}) {
            if ((BuildConfig.MERCHANT_LINK + route).equals(link)) {
                Merchant.open(this, route);
                return;
            }
        }
    }
}
