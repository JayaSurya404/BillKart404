package in.billkart.merchant.nativeapp;

import java.math.BigDecimal;

final class Checkout {
    private Checkout() {}

    static String money(long paise) {
        return "\u20b9" + BigDecimal.valueOf(paise, 2).toPlainString();
    }

    static long paise(String input) {
        String value = input.trim();
        if (!value.matches("[0-9]{1,10}(\\.[0-9]{1,2})?")) return -1;
        return new BigDecimal(value).movePointRight(2).longValueExact();
    }
}
