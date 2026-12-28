package in.billkart.merchant.nativeapp;

import java.io.IOException;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.SocketException;
import java.io.EOFException;

final class ReadPolicy {
    static final int BUDGET_MS = 70000;
    private ReadPolicy() {}

    static boolean retry(boolean read, int attempt, int status, IOException failure) {
        if (!read || attempt >= 2) return false;
        return status == 502 || status == 503 || status == 504 ||
            (status == 0 && (failure instanceof SocketTimeoutException ||
                failure instanceof ConnectException || failure instanceof SocketException ||
                failure instanceof EOFException));
    }
}
