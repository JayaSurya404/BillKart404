package in.billkart.merchant.nativeapp;

import org.junit.Test;
import static org.junit.Assert.*;

public class MenuLinkTest {
    private static final String ID = "55670000-2222-3333-4444-555555555555";

    @Test public void shopAndCounterShareOneContract() {
        assertEquals(ID, MenuLink.code(MenuLink.ORIGIN + "/s/" + ID));
        assertEquals(ID, MenuLink.code("  " + ID + "\n"));
    }

    @Test public void ignoreUnrelatedOrAmbiguousLinks() {
        for (String input : new String[]{null, "", "https://other.invalid/s/" + ID,
            MenuLink.ORIGIN + "/auth/" + ID, MenuLink.ORIGIN + "/s/" + ID + "/",
            MenuLink.ORIGIN + "/s/" + ID + "?next=other", "----", ID+"#frag"})
            assertNull(MenuLink.code(input));
    }
}
