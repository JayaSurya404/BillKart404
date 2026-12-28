package in.billkart.merchant.nativeapp;

import static org.junit.Assert.assertEquals;
import org.junit.Test;

public class CheckoutTest {
    @Test public void convertsTenderExactly() {
        assertEquals(2500L, Checkout.paise(" 25 "));
        assertEquals(2510L, Checkout.paise("25.1"));
        assertEquals(1L, Checkout.paise("0.01"));
        assertEquals(999999999999L, Checkout.paise("9999999999.99"));
    }

    @Test public void rejectsAmbiguousOrOutOfRangeAmounts() {
        for (String input : new String[]{"", "-1", "0.005", "9e2", "1,000", "1.", "10000000000"})
            assertEquals(-1L, Checkout.paise(input));
    }

    @Test public void formatsReceiptsAndChange() {
        assertEquals("\u20b925.00", Checkout.money(2500L));
        assertEquals("\u20b90.05", Checkout.money(Checkout.paise("10") - 995L));
    }
}
