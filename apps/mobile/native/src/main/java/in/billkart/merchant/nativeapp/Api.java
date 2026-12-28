package in.billkart.merchant.nativeapp;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.*;
import java.net.*;
import java.security.*;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

final class Api {
    static final String WEB=MenuLink.ORIGIN;
    static final String SERVER="https://billkart404-test-api.onrender.com/v1/";
    static final String AUTH=BuildConfig.SUPABASE_URL+"/auth/v1/";
    static final String KEY="merchant-v1";
    final SharedPreferences prefs;
    Api(Context ctx){prefs=ctx.getSharedPreferences("secure",0);}
    static JSONObject json(Object... args){
        JSONObject o=new JSONObject();
        try{for(int i=0;i<args.length;i+=2)o.put((String)args[i],args[i+1]);}
        catch(JSONException e){throw new IllegalArgumentException();}
        return o;
    }
    static String enc(byte[] b){return Base64.encodeToString(b,11);}
    private Key key() throws Exception{
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if(ks.containsAlias(KEY))return ks.getKey(KEY,null);
        KeyGenerator g=KeyGenerator.getInstance("AES","AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(KEY,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    void save(String name,String s)throws Exception{
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,key());
        c.updateAAD(name.getBytes(UTF_8));
        String result=enc(c.getIV())+"."+enc(c.doFinal(s.getBytes(UTF_8)));
        if(!prefs.edit().putString(name,result).commit())throw new IOException();
    }
    String read(String name)throws Exception{
        String value=prefs.getString(name,null);
        if(value==null)return null;
        String[] parts=value.split("\\.");
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(parts[0],11)));
        c.updateAAD(name.getBytes(UTF_8));
        return new String(c.doFinal(Base64.decode(parts[1],11)),UTF_8);
    }
    String start()throws Exception{
        byte[] bytes=new byte[48];new SecureRandom().nextBytes(bytes);
        String verifier=enc(bytes);
        save("login",json("time",System.currentTimeMillis(),"verifier",verifier).toString());
        return WEB+"/auth/android?challenge="+enc(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(UTF_8)));
    }
    void finish(String code)throws Exception{
        String value=read("login");
        if(value==null)throw new Failure("Start Google sign-in again.");
        JSONObject pending=new JSONObject(value);
        if(System.currentTimeMillis()-pending.getLong("time")>600000)throw new Failure("Sign-in expired. Try again.");
        token("pkce",json("auth_code",code,"code_verifier",pending.getString("verifier")));
        prefs.edit().remove("login").apply();
    }
    JSONObject token(String grant,JSONObject data)throws Exception{
        JSONObject result=(JSONObject)request(AUTH+"token?grant_type="+grant,data,null);
        JSONObject session=json("access",result.getString("access_token"),"refresh",result.getString("refresh_token"),
            "until",System.currentTimeMillis()+result.getLong("expires_in")*1000);
        save("session",session.toString());return session;
    }
    void logout() throws IOException{
        String old=null;
        try{old=read("session");}catch(Exception ignored){}
        // This runs on the I/O executor. Confirm local removal before leaving the account.
        if(!prefs.edit().clear().commit())throw new Failure("Could not clear local data. Retry sign-out.");
        try{if(old!=null)request(AUTH+"logout?scope=local",json(),new JSONObject(old).getString("access"));}
        catch(Exception ignored){}
    }
    static class Failure extends IOException {
        final int status;
        Failure(String s){this(s,0);}
        Failure(String s,int code){super(s);status=code;}
    }
    String access()throws Exception{
            String value=read("session");
            if(value==null)throw new Failure("Sign in again.");
            JSONObject s=new JSONObject(value);
            if(s.getLong("until")<System.currentTimeMillis()+60000)
                s=token("refresh_token",json("refresh_token",s.getString("refresh")));
            return s.getString("access");
    }
    Object call(String path,JSONObject body)throws Exception{
        String access=path.startsWith("public/")?null:access();
        boolean read=body==null;
        long deadline=android.os.SystemClock.elapsedRealtime()+ReadPolicy.BUDGET_MS;
        for(int attempt=0;;attempt++){
            int remaining=(int)(deadline-android.os.SystemClock.elapsedRealtime());
            if(remaining<1000)throw new Failure("Startup took too long. Refresh to try again.");
            try{return request(SERVER+path,body,access,read?Math.min(26000,remaining):65000);}
            catch(IOException e){
                int status=e instanceof Failure?((Failure)e).status:0;
                if(!ReadPolicy.retry(read,attempt,status,e))throw e;
                long pause=1000L*(attempt+1)+new SecureRandom().nextInt(500);
                if(android.os.SystemClock.elapsedRealtime()+pause+1000>=deadline)throw e;
                Thread.sleep(pause);
            }
        }
    }
    JSONObject upload(String path,String type,InputStream in)throws Exception{
        if(!Arrays.asList("image/jpeg","image/png","image/webp").contains(type)||in==null)
            throw new Failure("Choose a JPEG, PNG or WebP image.");
        ByteArrayOutputStream image=new ByteArrayOutputStream();
        byte[] buf=new byte[8192];int n;
        while((n=in.read(buf))!=-1){
            if(image.size()+n>5242880)throw new Failure("Choose an image up to 5 MB.");
            image.write(buf,0,n);
        }
        return (JSONObject)request(SERVER+path,null,access(),30000,image.toByteArray(),type);
    }
    private Object request(String link,JSONObject body,String token)throws Exception{
        return request(link,body,token,65000);
    }
    private Object request(String link,JSONObject body,String token,int timeout)throws Exception{
        return request(link,body,token,timeout,null,null);
    }
    private Object request(String link,JSONObject body,String token,int timeout,byte[] photo,String mime)throws Exception{
        HttpsURLConnection c=(HttpsURLConnection)new URL(link).openConnection();
        try{
            c.setInstanceFollowRedirects(false);c.setUseCaches(false);
            c.setConnectTimeout(Math.min(15000,timeout));c.setReadTimeout(timeout);
            if(link.startsWith(AUTH))c.setRequestProperty("apikey",BuildConfig.SUPABASE_PUBLISHABLE_KEY);
            if(link.startsWith(SERVER+"public/menu/")){
                String visitor=read("guestSession");
                if(visitor==null){visitor=UUID.randomUUID().toString();save("guestSession",visitor);}
                c.setRequestProperty("X-Menu-Session",visitor);
            }
            if(token!=null)c.setRequestProperty("Authorization","Bearer "+token);
            if(body!=null||photo!=null){
                byte[] bytes=photo==null?body.toString().getBytes(UTF_8):photo;
                c.setRequestMethod("POST");c.setDoOutput(true);
                c.setRequestProperty("Content-Type",photo==null?"application/json":mime);
                c.setFixedLengthStreamingMode(bytes.length);
                try(OutputStream stream=c.getOutputStream()){stream.write(bytes);}
            }
            int status=c.getResponseCode();
            if(status==401)throw new Failure("Session expired. Sign out and sign in again.");
            if(status==403)throw new Failure("Check your shop permissions or invitation.");
            if(status==409)throw new Failure("Details changed. Refresh and check the order first.",409);
            if(status==422)throw new Failure("Check the form, business hours and required fields.",422);
            if(status==429)throw new Failure("Too many requests. Wait a minute.");
            if(status==404)throw new Failure("No matching record found.",404);
            if(status>=500)throw new Failure(body==null?
                "Service unavailable. Wait a minute and refresh.":
                "Service unavailable. Check order status before trying again.",
                c.getHeaderField("Retry-After")==null?status:0);
            if(status<200||status>=300)throw new Failure("Request declined. Check details and try again.");
            if(link.startsWith(SERVER)&&c.getContentType()!=null&&c.getContentType().toLowerCase(Locale.ROOT).startsWith("text/html"))
                throw new Failure("Service is starting. Retry shortly.",503);
            ByteArrayOutputStream buffer=new ByteArrayOutputStream();
            try(InputStream stream=c.getInputStream()){
                byte[] bytes=new byte[8192];int n;
                while((n=stream.read(bytes))!=-1){
                    if(buffer.size()+n>4194304)throw new IOException();
                    buffer.write(bytes,0,n);
                }
            }
            if(c.getContentType()!=null&&c.getContentType().startsWith("image/webp")){
                byte[] image=buffer.toByteArray();
                if(image.length>131072)throw new Failure("Photo unavailable.");
                return android.graphics.BitmapFactory.decodeByteArray(image,0,image.length);
            }
            return buffer.size()==0?json():new JSONTokener(buffer.toString("UTF-8")).nextValue();
        }finally{c.disconnect();}
    }
}
