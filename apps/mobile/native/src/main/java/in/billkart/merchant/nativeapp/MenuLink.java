package in.billkart.merchant.nativeapp;

import java.util.Locale;
import java.util.regex.Pattern;

final class MenuLink {
    static final String ORIGIN = "https://billkart404-test.vercel.app";
    private static final String PREFIX = ORIGIN + "/s/";
    private static final Pattern CODE = Pattern.compile(
        "[A-Fa-f0-9]{8}-(?:[A-Fa-f0-9]{4}-){3}[A-Fa-f0-9]{12}");

    static String code(String input) {
        if (input == null) return null;
        String key = input.trim();
        if (key.startsWith(PREFIX)) key = key.substring(PREFIX.length());
        return CODE.matcher(key).matches() ? key.toLowerCase(Locale.ROOT) : null;
    }
    private MenuLink() {}
}
