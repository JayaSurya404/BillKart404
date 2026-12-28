package in.billkart.merchant.nativeapp;
import java.net.SocketTimeoutException;
import javax.net.ssl.SSLHandshakeException;
import org.junit.Test;
import static org.junit.Assert.*;

public class ReadPolicyTest {
    @Test public void neverRepeatWritesOrAuthenticationFailures() {
        for(int code:new int[]{0,401,403,409,429,500,502,503,504})
            assertFalse(ReadPolicy.retry(false,0,code,new SocketTimeoutException()));
        for(int code:new int[]{401,403,409,429,500})
            assertFalse(ReadPolicy.retry(true,0,code,null));
        assertFalse(ReadPolicy.retry(true,0,0,new SSLHandshakeException("TLS")));
    }
    @Test public void retriesAreBounded() {
        for(int code:new int[]{502,503,504}){
            assertTrue(ReadPolicy.retry(true,0,code,null));
            assertTrue(ReadPolicy.retry(true,1,code,null));
            assertFalse(ReadPolicy.retry(true,2,code,null));
        }
        assertTrue(ReadPolicy.retry(true,0,0,new SocketTimeoutException()));
    }
}
