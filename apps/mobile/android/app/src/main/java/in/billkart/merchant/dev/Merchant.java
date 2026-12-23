package in.billkart.merchant.dev;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Merchant")
public class Merchant extends Plugin {
    static boolean open(Activity activity, String route) {
        if (!BuildConfig.DEBUG) return false;
        String destination = destination(route);
        if (destination == null) return false;
        try {
            // The system browser owns OAuth and HttpOnly session cookies.
            activity.startActivity(new Intent(Intent.ACTION_VIEW,
                Uri.parse(destination)).addCategory(Intent.CATEGORY_BROWSABLE));
            return true;
        } catch (ActivityNotFoundException unavailable) {
            return false;
        }
    }

    private static String destination(String route) {
        if (!("shops".equals(route) || "account".equals(route))) return null;
        return BuildConfig.MERCHANT_ORIGIN + "/" + route;
    }

    @PluginMethod
    public void launch(PluginCall call) {
        if (open(getActivity(), call.getString("route"))) call.resolve();
        else call.reject("Merchant browser unavailable");
    }
}
