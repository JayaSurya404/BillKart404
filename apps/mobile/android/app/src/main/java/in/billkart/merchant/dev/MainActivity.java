package in.billkart.merchant.dev;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle state) {
        registerPlugin(Merchant.class);
        super.onCreate(state);
        if (state == null) handle(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handle(intent);
    }

    private void handle(Intent intent) {
        if (!Intent.ACTION_VIEW.equals(intent.getAction())) return;
        String link = intent.getDataString();
        if ("billkart-dev://merchant/shops".equals(link)) Merchant.open(this, "shops");
        if ("billkart-dev://merchant/account".equals(link)) Merchant.open(this, "account");
    }
}
