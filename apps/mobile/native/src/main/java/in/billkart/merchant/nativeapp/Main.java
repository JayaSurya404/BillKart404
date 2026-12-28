package in.billkart.merchant.nativeapp;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.util.*;
import java.util.concurrent.*;
import java.math.BigDecimal;
import org.json.*;
import static in.billkart.merchant.nativeapp.Api.json;

public final class Main extends androidx.activity.ComponentActivity {
    static final int INK=0xff102d2c, GREEN=0xff007957, MUTED=0xff48635c, PAPER=0xfff5f9f8, MINT=0xffe3f6ed;
    final Map<String,Set<String>> choices=new LinkedHashMap<>();
    String shopName;
    boolean restoring;
    boolean tamil;
    static final ExecutorService IO=Executors.newSingleThreadExecutor();
    Api api;
    LinearLayout content,root;
    TextView status;
    ProgressBar progress;
    JSONObject shop;
    boolean busy;
    Runnable back;
    int version;
    final Handler handler=new Handler(Looper.getMainLooper());
    final Map<String,Integer> basket=new LinkedHashMap<>();
    final Map<String,JSONObject> dishes=new LinkedHashMap<>();
    String source;
    boolean guest,parcel;
    int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    String money(long n){ return Checkout.money(n); }
    long paise(EditText input){ return Checkout.paise(input.getText().toString()); }
    String id(){return shop.optString("id");}
    String route(String feature){return "shops/"+feature+"?shop_id="+id();}
    boolean owner(){return "owner".equals(shop.optString("role"));}
    static JSONArray array(JSONObject o,String key){JSONArray a=o.optJSONArray(key);return a==null?new JSONArray():a;}
    static List<JSONObject> rows(JSONArray a){
        List<JSONObject> result=new ArrayList<>();
        for(int i=0;i<a.length();i++)if(a.optJSONObject(i)!=null)result.add(a.optJSONObject(i));
        return result;
    }
    @Override public void onCreate(Bundle b){
        androidx.core.splashscreen.SplashScreen.installSplashScreen(this);
        super.onCreate(b);
        api=new Api(this);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setBackgroundColor(PAPER);
        root.setOnApplyWindowInsetsListener((v,in)->{
            androidx.core.view.WindowInsetsCompat window = androidx.core.view.WindowInsetsCompat.toWindowInsetsCompat(in, v);
            androidx.core.graphics.Insets edges = window.getInsets(
                androidx.core.view.WindowInsetsCompat.Type.systemBars()
                | androidx.core.view.WindowInsetsCompat.Type.displayCutout()
                | androidx.core.view.WindowInsetsCompat.Type.ime());
            v.setPadding(edges.left, edges.top, edges.right, edges.bottom);
            return in;
        });
        setContentView(root);
        getOnBackPressedDispatcher().addCallback(this,new androidx.activity.OnBackPressedCallback(true){
            @Override public void handleOnBackPressed(){
                if(!busy){if(back==null)finish();else back.run();}
            }
        });
        tamil=api.prefs.getBoolean("tamil",false);
        if(!callback(getIntent()))first();
    }
    @Override protected void onNewIntent(Intent i){super.onNewIntent(i);callback(i);}
    @Override protected void onDestroy(){version++;handler.removeCallbacksAndMessages(null);super.onDestroy();}

    boolean callback(Intent i){
        Uri u=i.getData();
        if(u!=null && "https".equals(u.getScheme())){
            String key=MenuLink.code(u.toString());
            if(key==null||busy)return false;
            setIntent(new Intent()); startCart(key,true);return true;
        }
        if(u==null||!u.isHierarchical()||!"billkartnative".equals(u.getScheme())||!"login".equals(u.getAuthority())||!"/finish".equals(u.getPath()))return false;
        String code=u.getQueryParameter("code");
        if(code==null||!code.matches("[a-zA-Z0-9_-]{20,200}")||!api.prefs.contains("login"))return false;
        setIntent(new Intent());busy=false;login();
        run(()->{api.finish(code);return true;},ok->shops());return true;
    }
    void first(){if(api.prefs.contains("session"))shops();else login();}
    GradientDrawable shape(int color,int radius){
        GradientDrawable bg=new GradientDrawable();bg.setColor(color);bg.setCornerRadius(dp(radius));return bg;
    }
    LinearLayout box(LinearLayout parent,boolean horizontal,int color){
        LinearLayout line=new LinearLayout(this);line.setOrientation(horizontal?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        line.setGravity(Gravity.CENTER_VERTICAL);
        GradientDrawable surface=shape(color,18);
        if(parent==content && color==Color.WHITE)surface.setStroke(dp(1),0xffdae8e3);
        line.setBackground(surface);
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.bottomMargin=dp(10);
        parent.addView(line,lp);return line;
    }
    LinearLayout card(){LinearLayout c=box(content,false,Color.WHITE);c.setPadding(dp(16),dp(12),dp(16),dp(14));return c;}
    TextView label(LinearLayout p,String s,int size,int color,boolean bold){
        TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(color);t.setPadding(0,dp(4),0,dp(5));
        if(bold)t.setTypeface(Typeface.create("sans-serif",Typeface.BOLD));
        if(p.getOrientation()==LinearLayout.HORIZONTAL)p.addView(t,new LinearLayout.LayoutParams(0,-2,1));else p.addView(t);
        return t;
    }
    void title(LinearLayout p,String s){label(p,s,19,INK,true);}
    void note(LinearLayout p,String s){label(p,s,15,MUTED,false);}
    Button button(LinearLayout p,String s,boolean primary,Runnable action){
        Button b=new Button(this);b.setText(s);b.setAllCaps(false);b.setTextSize(15);b.setTextColor(primary?Color.WHITE:GREEN);
        b.setBackground(shape(primary?GREEN:MINT,14));b.setPadding(dp(10),dp(9),dp(10),dp(9));b.setMinWidth(0);b.setMinimumHeight(dp(48));
        b.setOnClickListener(v->{if(!busy)action.run();});
        boolean row=p.getOrientation()==LinearLayout.HORIZONTAL;
        LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(row?0:-1,-2,row?1:0);
        params.setMargins(0,dp(6),row?dp(5):0,dp(3));p.addView(b,params);
        return b;
    }
    EditText field(LinearLayout p,String name,String initial,boolean number){
        note(p,name);EditText e=new EditText(this);e.setSingleLine();e.setTextColor(INK);e.setTextSize(17);e.setHint(name);e.setHintTextColor(MUTED);
        if(number)e.setInputType(8194);
        e.setBackground(shape(PAPER,10));e.setPadding(dp(12),dp(12),dp(12),dp(12));e.setText(initial);e.setContentDescription(name);
        p.addView(e,new LinearLayout.LayoutParams(-1,-2));return e;
    }
    void page(String heading,Runnable previous){
        version++;handler.removeCallbacksAndMessages(null);back=previous;root.removeAllViews();
        LinearLayout bar=box(root,true,PAPER);bar.setPadding(dp(20),dp(12),dp(20),0);
        ImageView mark=new ImageView(this);
        mark.setImageResource(R.drawable.receipt);mark.setBackground(shape(GREEN,10));
        bar.addView(mark,dp(34),dp(34));
        label(bar,"BillKart",23,INK,true).setPadding(dp(8),0,0,0);
        if(previous!=null)button(bar,"‹  Back",false,previous);
        else if(shop==null && !api.prefs.contains("session"))
            button(bar,tamil?"English":"தமிழ்",false,()->{tamil=!tamil;api.prefs.edit().putBoolean("tamil",tamil).apply();login();});
        else label(bar,"",12,MUTED,false);
        progress=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);progress.setIndeterminate(true);
        root.addView(progress,-1,dp(4));progress.setVisibility(View.INVISIBLE);
        status=label(root,"",15,0xff943c2e,true);status.setPadding(dp(20),dp(6),dp(20),dp(8));status.setVisibility(View.GONE);
        ScrollView scroll=new ScrollView(this);root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        content=new LinearLayout(this);content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(18),0,dp(18),dp(28));scroll.addView(content);
        if(!heading.isEmpty())label(content,heading,27,INK,true).setPadding(0,dp(6),0,dp(17));
    }
    void message(String text){status.setText(text);status.setVisibility(View.VISIBLE);}
    void confirm(String text,Runnable act){
        new AlertDialog.Builder(this).setTitle("Review").setMessage(text).setPositiveButton("Confirm",(d,i)->act.run()).setNegativeButton("Back",null).show();
    }
    interface Task<T>{T get()throws Exception;}
    interface Done<T>{void show(T t);}
    <T> void run(Task<T> task,Done<T> done){
        if(busy)return;
        busy=true;progress.setVisibility(View.VISIBLE);status.setVisibility(View.GONE);int generation=version;
        Runnable slow=()->{
            if(generation==version && busy) message("Connecting to BillKart. The first request can take about a minute.");
        };
        handler.postDelayed(slow,3500);
        IO.execute(()->{
            try{T result=task.get();runOnUiThread(()->{handler.removeCallbacks(slow);if(generation!=version)return;busy=false;status.setVisibility(View.GONE);progress.setVisibility(View.INVISIBLE);done.show(result);});}
            catch(Exception e){runOnUiThread(()->{handler.removeCallbacks(slow);if(generation!=version)return;busy=false;status.setVisibility(View.GONE);progress.setVisibility(View.INVISIBLE);
                message(e instanceof Api.Failure?e.getMessage():"Connection interrupted. Check order status before retrying.");});}
        });
    }
    void fetch(String path,JSONObject body,Done<JSONObject> show){
        run(()->(JSONObject)api.call(path,body),show);
    }
    String tr(String en,String ta){return tamil?ta:en;}
    void login(){access(false);}
    void access(boolean signup){
        shop=null;
        page("",null);
        LinearLayout hero=box(content,true,0xffdef5e9);
        hero.setPadding(dp(15),dp(12),dp(8),dp(12));
        LinearLayout pitch=new LinearLayout(this);
        pitch.setOrientation(LinearLayout.VERTICAL);
        hero.addView(pitch,new LinearLayout.LayoutParams(0,-2,1));
        label(pitch,signup?tr("From your first bill","முதல் பில் முதல்"):tr("Your business,","உங்கள் வணிகம்,"),20,INK,true);
        label(pitch,signup?tr("to your next sale.","அடுத்த விற்பனை வரை."):tr("all in one place.","ஒரே இடத்தில்."),20,GREEN,true);
        ImageView art=new ImageView(this);art.setImageResource(R.drawable.storefront);
        hero.addView(art,dp(102),dp(104));
        LinearLayout c=card();
        title(c,signup?tr("Create your account","கணக்கை உருவாக்குங்கள்"):tr("Welcome back","மீண்டும் வரவேற்கிறோம்"));
        note(c,signup?tr("Set up a business or join your team.","கடை தொடங்கவும் அல்லது குழுவில் சேரவும்."):tr("Sign in to manage your business.","கடையை நிர்வகிக்க உள்நுழையவும்."));
        button(c,signup?tr("Sign up with Google","Google மூலம் பதிவு செய்யுங்கள்"):tr("Continue with Google","Google மூலம் தொடருங்கள்"),true,()->run(api::start,url->{
            try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));}
            catch(ActivityNotFoundException e){message("Install a browser for Google sign-in.");}
        }));
        button(c,signup?tr("Already registered? Sign in","உள்நுழையவும்"):tr("New to BillKart? Get started","கணக்கை உருவாக்கவும்"),false,()->access(!signup));
        LinearLayout guestBox=card();
        title(guestBox,tr("Order as a customer","வாடிக்கையாளராக ஆர்டர் செய்யுங்கள்"));
        button(guestBox,tr("Open a shop menu","கடை மெனு"),true,this::openShop);
        if(api.prefs.contains("guestOrder"))button(guestBox,tr("Last receipt","கடைசி ரசீது"),false,this::lastGuest);
        legal();
    }
    void legal(){
        LinearLayout links=box(content,true,PAPER);
        for(String path:new String[]{"privacy","terms"})
            button(links,path.equals("privacy")?"Privacy":"Terms",false,()->{
                try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(Api.WEB+"/"+path)));}
                catch(ActivityNotFoundException e){message("Open "+Api.WEB+"/"+path);}
            });
        label(content,"BillKart "+BuildConfig.VERSION_NAME+"  ·  Review environment  ·  No live payments",12,MUTED,false).setGravity(Gravity.CENTER);
    }
    final androidx.activity.result.ActivityResultLauncher<String> pickQr=registerForActivityResult(
        new androidx.activity.result.contract.ActivityResultContracts.GetContent(),uri->{
            if(uri==null||!"content".equals(uri.getScheme()))return;
            run(()->{
                BitmapFactory.Options opts=new BitmapFactory.Options();opts.inJustDecodeBounds=true;opts.inSampleSize=1;
                try(var stream=getContentResolver().openInputStream(uri)){BitmapFactory.decodeStream(stream,null,opts);}
                if(opts.outWidth<=0||opts.outHeight<=0||opts.outWidth>20000||opts.outHeight>20000)
                    throw new Api.Failure("Select a clear QR image.");
                while(Math.max(opts.outWidth,opts.outHeight)/opts.inSampleSize>1600)opts.inSampleSize*=2;
                opts.inJustDecodeBounds=false;
                try(var stream=getContentResolver().openInputStream(uri)){return decode(BitmapFactory.decodeStream(stream,null,opts));}
            },this::openCode);
        });
    final androidx.activity.result.ActivityResultLauncher<Void> camera=registerForActivityResult(
        new androidx.activity.result.contract.ActivityResultContracts.TakePicturePreview(),photo->{
            if(photo!=null)run(()->decode(photo),this::openCode);
        });
    String decode(Bitmap image)throws Api.Failure{
        if(image==null)throw new Api.Failure("Select a QR image.");
        int w=image.getWidth(),h=image.getHeight();
        int[] pixels=new int[w*h];image.getPixels(pixels,0,w,0,0,w,h);
        var source=new com.google.zxing.RGBLuminanceSource(w,h,pixels);
        try{
            return new com.google.zxing.qrcode.QRCodeReader().decode(
                new com.google.zxing.BinaryBitmap(new com.google.zxing.common.HybridBinarizer(source)),
                Collections.singletonMap(com.google.zxing.DecodeHintType.TRY_HARDER,true)).getText();
        }catch(com.google.zxing.ReaderException ex){throw new Api.Failure("Move closer to the shop QR or paste the menu link.");}
    }
    void openCode(String text){
        String key=MenuLink.code(text);
        if(key==null){message("Use a BillKart shop QR or menu link.");return;}
        startCart(key,true);
    }
    void openShop(){
        page(tr("Open a shop menu","கடை மெனு"),this::first);
        LinearLayout c=card();
        title(c,tr("Shop QR","கடை QR"));
        note(c,tr("Take a close photo of the QR at the counter, or choose a saved image.","கவுண்டரில் உள்ள QR படத்தை எடுக்கவும்."));
        button(c,tr("Photograph QR","QR படம் எடுக்கவும்"),true,()->{
            try{camera.launch(null);}catch(ActivityNotFoundException ex){message("Choose a saved QR or paste the shop link.");}
        });
        button(c,tr("Choose QR image","QR படத்தைத் தேர்ந்தெடு"),false,()->{
            try{pickQr.launch("image/*");}catch(ActivityNotFoundException ex){message("Paste the shop link instead.");}
        });
        LinearLayout link=card();EditText text=field(link,tr("Menu link or code","மெனு இணைப்பு"),"",false);
        button(link,tr("Open menu","மெனுவைத் திற"),true,()->openCode(value(text)));
        if(api.prefs.contains("recentMenu"))button(content,"Reopen last menu",false,()->run(()->api.read("recentMenu"),this::openCode));
        if(api.prefs.contains("guestOrder"))button(content,"Last receipt",false,this::lastGuest);
    }
    void shops(){
        shop=null;page("Your shops",null);
        LinearLayout list=box(content,false,PAPER);
        button(content,"Add a shop",true,()->profile(json(),this::shops));
        button(content,"Join with an invite",false,()->{
            page("Join a shop",this::shops);LinearLayout c=card();
            EditText code=field(c,"Invite code","",false);
            button(c,"Join shop",true,()->fetch("shops/join",json("code",value(code)),o->shops()));
        });
        button(content,"Order as a customer",false,this::openShop);
        button(content,"Refresh shops",false,this::shops);
        button(content,"Sign out",false,()->run(()->{api.logout();return true;},ok->login()));
        legal();
        run(()->(JSONArray)api.call("shops",null),a->{
            if(a.length()==0)note(list,"Set up your first shop or join with an invitation.");
            for(JSONObject entry:rows(a)){
                LinearLayout c=box(list,false,Color.WHITE);c.setPadding(dp(16),dp(12),dp(16),dp(12));
                title(c,entry.optString("name"));note(c,entry.optString("role").toUpperCase(Locale.ROOT)+(entry.has("open")?(entry.optBoolean("open")?"   ·   Open":"   ·   Closed"):""));
                button(c,"Open dashboard",true,()->{shop=entry;home();});
            }
        });
    }
    Spinner select(LinearLayout c,String label,String current,String... items){
        note(c,label);
        Spinner sp=new Spinner(this);sp.setContentDescription(label);
        sp.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,items));
        sp.setSelection(Math.max(0,Arrays.asList(items).indexOf(current)));
        c.addView(sp,-1,dp(52));return sp;
    }
    String selected(Spinner sp){return sp.getSelectedItem().toString();}
    void profile(JSONObject p,Runnable previous){
        boolean create=!p.has("id");
        page(create?"Shop setup":"Shop settings",previous);
        String sid=p.optString("id",UUID.randomUUID().toString());
        LinearLayout c=card();title(c,"Business details");
        EditText name=field(c,"Shop name",p.optString("name"),false);
        Spinner category=select(c,"Category",p.optString("category"),"Tea & coffee","Tiffin","Fast food","Juice & ice cream","Bakery","Grocery","Service","Other");
        Spinner mode=select(c,"Operating mode",p.optString("mode"),"Quick serve","Retail","Service");
        Spinner lang=select(c,"Menu language",p.optString("language","Both"),"English","Tamil","Both");
        EditText address=field(c,"Address",p.optString("address"),false),pin=field(c,"PIN code",p.optString("pin"),true),phone=field(c,"Mobile number",p.optString("phone"),true);
        LinearLayout h=card();title(h,"Business hours · IST");
        EditText opens=field(h,"Opens · HH:mm",p.optString("opens","07:00"),false),closes=field(h,"Closes · HH:mm",p.optString("closes","21:00"),false);
        EditText reset=field(h,"Daily token reset · HH:mm",p.optString("reset","00:00"),false);
        CheckBox[] active=days(h,p);
        CheckBox paused=toggle(h,"Pause orders",p.optBoolean("paused"));
        LinearLayout tax=card();title(tax,"Tax registration");
        Spinner regime=select(tax,"GST status",p.optString("tax"),"Unregistered","Regular","Composition");
        EditText gst=field(tax,"GSTIN if registered",p.optString("gstin"),false);
        button(content,create?"Create shop":"Save changes",true,()->{
            JSONArray days=checked(active);
            if(value(name).isEmpty()||value(address).length()<3||!value(pin).matches("[1-9][0-9]{5}")||!value(phone).matches("[6-9][0-9]{9}")){
                message("Enter your business name, address, six-digit PIN and ten-digit mobile number.");return;
            }
            if(days.length()==0||value(opens).equals(value(closes))){message("Check opening days and times.");return;}
            fetch("shops",json("id",sid,"revision",p.optInt("revision"),"name",value(name),"address",value(address),
                "phone",value(phone),"pin",value(pin),"category",selected(category),"mode",selected(mode),"language",selected(lang),
                "tax",selected(regime),"gstin",value(gst).toUpperCase(Locale.ROOT),"days",days,"opens",value(opens),
                "closes",value(closes),"reset",value(reset),"paused",paused.isChecked()),r->shops());
        });
    }
    CheckBox[] days(LinearLayout p,JSONObject data){
        String[] names={"Mon","Tue","Wed","Thu","Fri","Sat","Sun"};
        CheckBox[] result=new CheckBox[7];JSONArray days=array(data,"days");
        LinearLayout line=null;
        for(int i=0;i<7;i++){
            if(i%3==0)line=box(p,true,Color.WHITE);
            boolean on=!data.has("days");for(int d=0;d<days.length();d++)if(days.optInt(d)==i)on=true;
            result[i]=toggle(line,names[i],on);
            result[i].setLayoutParams(new LinearLayout.LayoutParams(0,-2,1));
        }
        return result;
    }
    JSONArray checked(CheckBox[] boxes){
        JSONArray result=new JSONArray();
        for(int i=0;i<boxes.length;i++)if(boxes[i].isChecked())result.put(i);
        return result;
    }
    void shortcut(LinearLayout parent,String name,String detail,Runnable open){
        LinearLayout action=box(parent,true,Color.WHITE);
        action.setPadding(dp(15),dp(10),dp(15),dp(10));
        LinearLayout left=new LinearLayout(this);left.setOrientation(LinearLayout.VERTICAL);
        action.addView(left,new LinearLayout.LayoutParams(0,-2,5));
        label(left,name,17,INK,true);label(left,detail,14,MUTED,false);
        label(action,"›",25,GREEN,true).setGravity(Gravity.END);
        action.setContentDescription(name+", "+detail);action.setFocusable(true);
        action.setOnClickListener(v->{if(!busy)open.run();});
    }
    void home(){
        page(shop.optString("name"),this::shops);
        String role=shop.optString("role");
        LinearLayout stats=box(content,false,INK);stats.setPadding(dp(18),dp(15),dp(18),dp(15));
        label(stats,role.toUpperCase(Locale.ROOT)+(owner()?(shop.optBoolean("open")?"   /   OPEN":"   /   CLOSED"):""),13,MINT,true);
        if(!role.equals("kitchen")&&!role.equals("accountant")){
            if(api.prefs.contains("pending:"+id()))button(content,"Recover last order",true,this::recover);
            else button(content,"New counter bill",true,()->fetch(route("assisted"),json(),o->startCart(o.optString("code"),false)));
            button(content,"Find payment or receipt",false,this::lookup);
        }
        title(content,"Workspace");
        if(owner())shortcut(content,"Billing & services","Sales, service tokens and cash drawer",()->sales(0));
        if(!role.equals("accountant"))shortcut(content,"Kitchen queue","New, preparing and ready orders",()->kitchen("paid",0));
        if(owner())shortcut(content,"Products & QR","Catalogue, stock, offers and counters",this::menu);
        if(owner()||role.equals("accountant"))shortcut(content,"Finance","Collections, refunds and settlements",()->finance(0));
        if(owner()){
            title(content,"Business");
            shortcut(content,"Customers","Visits and privacy requests",()->customers(0,0,"all"));
            shortcut(content,"Campaigns","Request and review promotions",()->campaigns(0));
            shortcut(content,"WhatsApp","Templates and delivery history",this::whatsapp);
            shortcut(content,"Subscription","Plans, access and credits",this::subscription);
            title(content,"Manage");
            shortcut(content,"Staff access","Invite and manage team members",this::staff);
            shortcut(content,"Shop settings","Profile, tax and opening hours",()->profile(shop.optJSONObject("profile")==null?json("id",id()):shop.optJSONObject("profile"),this::home));
            fetch(route("billing"),json("action","view"),o->{
                JSONObject a=o.optJSONObject("closing");if(a==null)return;
                long total=0;for(String k:new String[]{"cash","external_upi","external_card"})total+=a.optLong(k);
                label(stats,money(total),30,Color.WHITE,true);label(stats,"Net sales   ·   "+o.optString("day"),15,MINT,false);
                if(o.optJSONObject("drawer")!=null)label(stats,"Cash in drawer   "+money(o.optJSONObject("drawer").optLong("expected")),14,MINT,false);
            });
        }
        button(content,"Switch shop or sign out",false,this::shops);
    }

    void startCart(String code,boolean customer){
        if(MenuLink.code(code)==null){message("Publish the shop menu first.");return;}
        restoring=customer;guest=customer;source=code;parcel=false;basket.clear();choices.clear();dishes.clear();loadCart();
    }
    void loadCart(){
        page(guest?"Shop menu":"Counter",guest?this::openShop:this::home);
        button(content,"Refresh menu",false,this::loadCart);
        String link=source;
        run(()->{
            JSONObject result=(JSONObject)api.call("public/menu/"+link,null);
            if(guest){
                api.save("recentMenu",link);
                String stored=api.read("basket");
                if(stored!=null&&restoring){
                    JSONObject snapshot=new JSONObject(stored);
                    if(link.equals(snapshot.optString("code")))result.put("localBasket",snapshot);
                }
            }
            return result;
        },o->{
            dishes.clear();
            shopName=o.optString("shop","Menu");
            if(!"open".equals(o.optString("status"))){
                title(content,shopName);note(content,"Ordering is "+o.optString("status")+". Check back during opening hours.");return;
            }
            for(JSONObject dish:rows(array(o,"items")))if(dish.optBoolean("available"))dishes.put(dish.optString("id"),dish);
            basket.keySet().retainAll(dishes.keySet());
            JSONObject snapshot=o.optJSONObject("localBasket");
            if(snapshot!=null){
                parcel=snapshot.optBoolean("parcel");
                for(JSONObject line:rows(array(snapshot,"lines"))){
                    String key=line.optString("id");JSONObject item=dishes.get(key);
                    if(item==null)continue;
                    int n=line.optInt("quantity");
                    if(n<1||n>99)continue;
                    Set<String> extras=new TreeSet<>();
                    JSONArray selected=array(line,"modifiers");
                    for(int i=0;i<selected.length();i++)extras.add(selected.optString(i));
                    choices.put(key,extras);basket.put(key,n);
                }
            }
            restoring=false;
            for(String key:new ArrayList<>(choices.keySet())){
                if(!dishes.containsKey(key)){choices.remove(key);continue;}
                Set<String> active=new HashSet<>();
                for(JSONObject extra:rows(array(dishes.get(key),"modifiers")))if(extra.optBoolean("available"))active.add(extra.optString("id"));
                if(choices.get(key).retainAll(active))basket.remove(key);
            }
            cart(shopName);
        });
    }
    void saveCart(){
        if(!guest)return;
        JSONArray lines=new JSONArray();
        for(String k:basket.keySet())lines.put(json("id",k,"quantity",basket.get(k),
            "modifiers",new JSONArray(choices.getOrDefault(k,Collections.emptySet()))));
        String saved=json("code",source,"parcel",parcel,"lines",lines).toString();int generation=version;
        IO.execute(()->{
            try{api.save("basket",saved);}
            catch(Exception e){runOnUiThread(()->{if(generation==version)message("Could not save this cart on the device.");});}
        });
    }
    void cart(String name){
        page(name,guest?this::openShop:this::home);
        if(dishes.isEmpty())note(content,"No available items right now.");
        Button review=button(content,"Review order",true,this::quote);
        Runnable update=()->{
            long total=0;int units=0;
            for(String k:basket.keySet()){units+=basket.get(k);total+=basket.get(k)*unitPrice(k);}
            review.setText(units==0?"Select items below":"Check total  ·  "+units+" items  ·  "+money(total));
        };
        update.run();
        CheckBox check=new CheckBox(this);check.setText(R.string.pack_parcel);check.setTextColor(INK);check.setChecked(parcel);
        check.setOnCheckedChangeListener((v,b)->{parcel=b;saveCart();});content.addView(check);
        String category="";
        for(JSONObject dish:dishes.values()){
            if(!dish.optString("category").equals(category))title(content,category=dish.optString("category"));
            String k=dish.optString("id");LinearLayout c=card();
            title(c,dish.optString("name")+"   "+money(dish.optLong("price")));
            if(!dish.isNull("tamil")&&!dish.optString("tamil").isEmpty())note(c,dish.optString("tamil"));
            if(!dish.isNull("image_id"))showPhoto(c,"public/menu/"+source+"/photo/"+dish.optString("image_id"),dish.optString("name"));
            if(dish.optInt("weight_grams")>0)note(c,dish.optInt("weight_grams")+" g");
            for(JSONObject option:rows(array(dish,"modifiers")))if(option.optBoolean("available")){
                String oid=option.optString("id");Set<String> ids=choices.computeIfAbsent(k,key->new TreeSet<>());
                CheckBox extra=toggle(c,option.optString("name")+"  + "+money(option.optLong("price")),ids.contains(oid));
                extra.setOnCheckedChangeListener((v,on)->{
                    if(on && ids.size()>=8){v.setChecked(false);message("Choose up to eight extras.");return;}
                    if(on)ids.add(oid);else ids.remove(oid);saveCart();
                    update.run();
                });
            }
            LinearLayout line=box(c,true,Color.WHITE);
            TextView qty=new TextView(this);
            button(line,"−",false,()->{
                int n=basket.getOrDefault(k,0);if(n<=1)basket.remove(k);else basket.put(k,n-1);
                qty.setText(String.valueOf(basket.getOrDefault(k,0)));saveCart();update.run();
            }).setContentDescription("Remove "+dish.optString("name"));
            qty.setTextColor(INK);qty.setTextSize(19);qty.setText(String.valueOf(basket.getOrDefault(k,0)));qty.setGravity(Gravity.CENTER);
            line.addView(qty,new LinearLayout.LayoutParams(0,-2,1));
            button(line,"+ Add",false,()->{
                int n=Math.min(99,basket.getOrDefault(k,0)+1);basket.put(k,n);qty.setText(String.valueOf(n));saveCart();update.run();
            }).setContentDescription("Add "+dish.optString("name"));
        }
        button(content,"Check total",true,this::quote);
    }
    long unitPrice(String key){
        JSONObject dish=dishes.get(key);long value=dish.optLong("price");
        for(JSONObject extra:rows(array(dish,"modifiers")))
            if(choices.getOrDefault(key,Collections.emptySet()).contains(extra.optString("id")))value+=extra.optLong("price");
        return value;
    }
    void quote(){
        if(basket.isEmpty()){message("Add an item first.");return;}
        if(basket.size()>40){message("Choose up to 40 different products.");return;}
        JSONArray lines=new JSONArray(),priced=new JSONArray();long total=0;
        for(String k:basket.keySet()){
            JSONObject item=dishes.get(k);int n=basket.get(k);Object grams=item.opt("weight_grams");
            JSONArray options=new JSONArray(choices.getOrDefault(k,Collections.emptySet()));
            lines.put(json("id",k,"quantity",n,"weight_grams",grams,"modifiers",options));
            priced.put(json("id",k,"quantity",n,"weight_grams",grams,"price",unitPrice(k),"modifiers",options));
            total+=n*unitPrice(k);
        }
        long subtotal=total;boolean pack=parcel;
        fetch("public/menu/"+source+"/quote",json("lines",lines,"parcel",pack),o->{
            if(!"open".equals(o.optString("status"))||o.optLong("subtotal",-1)!=subtotal){
                message("Check shop hours, stock and current prices. Refresh your menu.");button(content,"Reload",false,this::loadCart);return;
            }
            parcel=pack;page("Review order",()->cart(shopName));
            LinearLayout c=card();
            title(c,shopName);
            for(String k:basket.keySet()){
                note(c,basket.get(k)+" × "+dishes.get(k).optString("name")+"   "+money(basket.get(k)*unitPrice(k)));
                for(JSONObject extra:rows(array(dishes.get(k),"modifiers")))
                    if(choices.getOrDefault(k,Collections.emptySet()).contains(extra.optString("id")))note(c,"+ "+extra.optString("name"));
            }
            note(c,"Subtotal   "+money(subtotal)+"\nParcel   "+money(o.optLong("fee"))+"\nSavings   "+money(o.optLong("saving")));
            title(c,"Verified total   "+money(o.optLong("total_paise")));
            if(guest)note(c,"Pay at the counter. Your order stays unpaid until staff confirm receipt. No online charge.");
            JSONObject order=json("attempt",UUID.randomUUID().toString(),"lines",priced,"parcel",pack,
                "fee",o.optLong("fee"),"saving",o.optLong("saving"));
            if(guest){
                button(content,"Place order",true,()->confirm("Send this order to "+shopName+"? No online charge.",()->{
                    run(()->{
                        String prior=api.read("guestOrder");
                        if(prior!=null){
                            JSONObject old=new JSONObject(prior);
                            if(!old.optBoolean("received")&&!old.optString("attempt").equals(order.optString("attempt")))
                                throw new Api.Failure("Check your last order before starting another.");
                        }
                        api.save("guestOrder",json("attempt",order.getString("attempt"),"code",source,"shop",shopName).toString());
                        return guestRequest(source,shopName,order);
                    },this::guestReceipt);
                }));
                return;
            }
            button(content,"Create unpaid order",true,()->{
                String path=route("assisted"),key="pending:"+id();
                JSONObject payload=json("code",source,"order",order);
                run(()->{
                    String existing=api.read(key);
                    if(existing!=null&&!existing.equals(payload.toString()))throw new Api.Failure("Recover the previous order from the dashboard first.");
                    api.save(key,payload.toString());
                    JSONObject result;
                    try{result=(JSONObject)api.call(path,payload);}
                    catch(Api.Failure f){if(f.getMessage().startsWith("Details changed"))api.prefs.edit().remove(key).apply();throw f;}
                    api.prefs.edit().remove(key).apply();return result;
                },this::receipt);
            });
        });
    }
    JSONObject guestRequest(String code,String name,JSONObject order)throws Exception{
        JSONObject result;
        try{result=(JSONObject)api.call("public/menu/"+code+"/cash",order);}
        catch(Api.Failure e){
            if(e.status==409||e.status==422||e.status==404)
                api.prefs.edit().remove("guestOrder").apply();
            throw e;
        }
        if(order.has("lines"))api.prefs.edit().remove("basket").apply();
        api.save("guestOrder",json("attempt",order.getString("attempt"),"code",code,"shop",name,"received",true).toString());
        result.put("shop",name).put("code",code);
        return result;
    }
    void lastGuest(){
        run(()->{
            JSONObject saved=new JSONObject(api.read("guestOrder"));
            String code=MenuLink.code(saved.optString("code"));
            if(code==null){
                // Earlier releases did not save the store. Only link an old attempt
                // after the server verifies the shop, attempt and device session.
                String recent=MenuLink.code(api.read("recentMenu"));
                if(recent==null)throw new Api.Failure("Open the original shop link, then choose Last receipt.");
                JSONObject receipt=(JSONObject)api.call("public/menu/"+recent+"/cash",json("attempt",saved.getString("attempt")));
                JSONObject store=(JSONObject)api.call("public/menu/"+recent,null);
                saved.put("code",recent).put("shop",store.getString("shop")).put("received",true);
                api.save("guestOrder",saved.toString());
                return receipt.put("code",recent).put("shop",store.getString("shop"));
            }
            return guestRequest(code,saved.optString("shop"),json("attempt",saved.getString("attempt")));
        },this::guestReceipt);
    }
    void guestReceipt(JSONObject result){
        page("Order receipt",this::first);
        LinearLayout c=card();note(c,result.optString("shop"));
        label(c,result.optString("reference"),26,GREEN,true).setTextIsSelectable(true);
        title(c,result.optString("status").toUpperCase(Locale.ROOT)+"   "+money(result.optLong("total")));
        if(!result.isNull("token"))title(c,"Token #"+result.optInt("token")+" / "+result.optString("stage"));
        items(c,result);
        if(!result.isNull("day"))note(c,"Business day · "+result.optString("day"));
        String state=!result.isNull("cancelled")?"cancelled":result.optString("status");
        if ("expired".equals(state) || "cancelled".equals(state)) {
            note(c,!result.isNull("cancelled")?"Cancelled · check any payment return at the counter.":"This order is closed.");
            button(c,"Back to menu",true,()->startCart(result.optString("code"),true));
        } else {
            if ("unpaid".equals(state)) note(c,"Show this reference to staff. No live payments in this environment.");
            button(c,"Refresh receipt",true,this::lastGuest);
        }
    }
    void recover(){
        String key="pending:"+id(),path=route("assisted");
        run(()->{
            JSONObject cached=new JSONObject(api.read(key));
            JSONObject payload=json("code",cached.getString("code"),"order",json("attempt",cached.getJSONObject("order").getString("attempt")));
            JSONObject result=(JSONObject)api.call(path,payload);
            api.prefs.edit().remove(key).apply();return result;
        },this::receipt);
    }
    void lookup(){
        page("Payment counter",this::home);LinearLayout c=card();
        EditText ref=field(c,"10-character reference","",false);
        button(c,"Find order",true,()->{
            String s=ref.getText().toString().trim().toUpperCase(Locale.ROOT);
            if(!s.matches("[A-F0-9]{10}")){message("Enter a valid reference.");return;}
            find(s);
        });
    }
    void find(String ref){fetch(route("counter"),json("reference",ref),this::receipt);}
    void items(LinearLayout c,JSONObject o){
        for(JSONObject line:rows(array(o,"items")))note(c,line.optInt("quantity")+" × "+line.optString("name"));
    }
    void receipt(JSONObject o){
        String ref=o.optString("reference"),state=o.optString("status");long total=o.optLong("total");
        page("Order receipt",this::home);LinearLayout c=card();
        label(c,ref,20,GREEN,true).setTextIsSelectable(true);
        title(c,state.toUpperCase(Locale.ROOT)+"   "+money(total));
        if(!o.isNull("token"))title(c,"Token #"+o.optInt("token")+"  ·  "+o.optString("stage"));
        items(c,o);
        if(!o.isNull("tender"))note(c,"Tender "+money(o.optLong("tender"))+"    Change "+money(o.optLong("change")));
        note(c,o.optString("method").replace('_',' '));
        button(c,"Check latest status",false,()->find(ref));
        if(!o.isNull("day"))note(c,"Business day · "+o.optString("day"));
        if(!o.isNull("cancelled"))note(c,"Cancelled · verify any refund before returning cash.");
        else if("paid".equals(o.optString("stage"))&&!"cashier".equals(shop.optString("role"))&&"cash".equals(o.optString("method"))){
            button(c,"Cancel paid order",false,()->confirm("Cancel "+ref+"? Refunds must be recorded separately in Finance.",
                ()->fetch(route("cancel"),json("reference",ref,"stage","paid","reason","customer"),r->find(ref))));
        }
        else if(state.equals("unpaid")&&o.optString("method").equals("cash")){
            LinearLayout pay=card();EditText amount=field(pay,"Cash received in rupees",BigDecimal.valueOf(total,2).toPlainString(),true);
            button(pay,"Record cash",true,()->{
                long tender=paise(amount);
                if(tender<total){message("Enter the full amount received.");return;}
                confirm("Received "+money(tender)+" cash? Return "+money(tender-total)+" change.",
                    ()->fetch(route("counter"),json("reference",ref,"tender",tender),this::receipt));
            });
            for(String mode:new String[]{"external_upi","external_card"}){
                String method=mode.endsWith("upi")?"external UPI":"card terminal";
                button(pay,"Record "+method,false,()->confirm("Already received "+money(total)+" via "+method+"? This only records a payment.",
                    ()->fetch(route("counter"),json("reference",ref,"expected",total,"external",mode),this::receipt)));
            }
            button(pay,"Cancel unpaid order",false,()->confirm("Cancel "+ref+" at the customer's request?",()->
                fetch(route("cancel"),json("reference",ref,"stage","pending","reason","customer"),r->find(ref))));
        }
        button(content,"Dashboard",false,this::home);
    }
    void kitchen(String stage,int n){
        page("Kitchen",this::home);LinearLayout tabs=box(content,true,PAPER);
        String[] stages={"paid","preparing","ready"},names={"New","Preparing","Ready"};
        for(int i=0;i<3;i++){String key=stages[i];button(tabs,names[i],key.equals(stage),()->kitchen(key,0));}
        button(content,"Refresh queue",false,()->kitchen(stage,n));
        fetch(route("kitchen")+"&"+stage+"="+n,null,o->{
            int count=0;
            for(JSONObject order:rows(array(o,"orders"))){
                if(!stage.equals(order.optString("stage")))continue;
                count++;LinearLayout c=card();String ref=order.optString("reference");
                title(c,"#"+order.optInt("token")+(order.optBoolean("parcel")?"  ·  Parcel":""));
                note(c,ref);items(c,order);
                String next=stage.equals("paid")?"preparing":stage.equals("preparing")?"ready":"collected";
                button(c,"Mark "+next,true,()->confirm("Move #"+order.optInt("token")+" to "+next+"?",()->
                    fetch(route("kitchen"),json("reference",ref,"stage",next),r->kitchen(stage,n))));
            }
            if(count==0)note(content,"No orders in this queue.");
            if(n>0)button(content,"Previous",false,()->kitchen(stage,n-1));
            JSONObject lanes=o.optJSONObject("lanes");
            if(lanes!=null&&lanes.optJSONObject(stage)!=null&&lanes.optJSONObject(stage).optInt("total")>(n+1)*o.optInt("size",25))
                button(content,"Next",false,()->kitchen(stage,n+1));
        });
    }

    void menu(){
        page("Products and QR",this::home);
        button(content,"Reload catalogue",false,this::menu);
        fetch(route("menu"),null,o->{
            if(!o.isNull("code")){
                String code=o.optString("code");
                button(content,"Show customer QR",true,()->qr(code));
                button(content,"Manage counter links",false,()->counters(o));
            }
            else button(content,"Publish menu",true,()->confirm("Enable public ordering?",()->fetch(route("qr"),json("enabled",true),r->menu())));
            button(content,"Parcel fees & offers",false,()->rules(o.optJSONObject("checkout")));
            button(content,"Add category",false,()->category(json("id",UUID.randomUUID().toString(),"active",true)));
            for(JSONObject group:rows(array(o,"categories"))){
                String gid=group.optString("id");
                LinearLayout c=card();title(c,group.optString("name")+(group.optBoolean("active")?"":" · Hidden"));
                LinearLayout actions=box(c,true,Color.WHITE);
                button(actions,"Edit group",false,()->category(group));
                button(actions,"Add item",false,()->product(json("id",UUID.randomUUID().toString(),"category_id",gid,"active",true,"available",true),null));
                for(JSONObject item:rows(array(o,"products")))if(gid.equals(item.optString("category_id"))){
                    String k=item.optString("id");JSONObject stock=o.optJSONObject("stock");
                    button(c,item.optString("name")+"   "+money(item.optLong("price_paise"))+
                        (item.optBoolean("active")&&item.optBoolean("available")?"":"  ·  Off"),false,
                        ()->product(item,stock==null?null:stock.optJSONObject(k)));
                    if(item.isNull("parent_id"))button(c,"Add variant · "+item.optString("name"),false,
                        ()->product(json("id",UUID.randomUUID().toString(),"category_id",gid,"parent_id",k,"active",true,"available",true),null));
                    for(JSONObject extra:rows(array(o,"modifiers")))if(k.equals(extra.optString("product_id")))
                        button(c,"Edit extra · "+extra.optString("name"),false,()->extra(extra));
                    button(c,"Add extra · "+item.optString("name"),false,()->extra(json("id",UUID.randomUUID().toString(),
                        "product_id",k,"active",true,"available",true)));
                }
            }
        });
    }
    void extra(JSONObject o){
        page("Product extra",this::menu);LinearLayout c=card();
        EditText name=field(c,"Name",o.optString("name"),false),tamilName=field(c,"Tamil name",o.optString("tamil"),false);
        EditText price=field(c,"Additional price",Register.decimal(o.optLong("price_paise")),true);
        CheckBox visible=toggle(c,"Visible",o.optBoolean("active")),available=toggle(c,"Available",o.optBoolean("available"));
        button(c,"Save extra",true,()->fetch(route("menu"),json("kind","modifier","id",o.optString("id"),"revision",o.optInt("revision"),
            "product_id",o.optString("product_id"),"name",value(name),"tamil",value(tamilName),"price_paise",paise(price),
            "active",visible.isChecked(),"available",available.isChecked()),r->menu()));
    }
    void rules(JSONObject data){
        JSONObject o=data==null?json():data;
        page("Parcel fees & offers",this::menu);LinearLayout c=card();
        EditText fee=field(c,"Parcel fee in rupees",Register.decimal(o.optLong("fee")),true),
            percent=field(c,"Discount percentage",o.optString("percent","0"),true),
            minimum=field(c,"Minimum subtotal",Register.decimal(o.optLong("minimum")),true),
            cap=field(c,"Maximum saving",Register.decimal(o.optLong("cap")),true),
            daily=field(c,"Daily redemptions",o.optString("daily","0"),true);
        button(c,"Save offer",true,()->{
            if(!value(percent).matches("[0-9]{1,3}")||!value(daily).matches("[0-9]{1,6}")){message("Check percentage and daily limit.");return;}
            if(Integer.parseInt(value(percent))>0&&(paise(cap)<=0||Integer.parseInt(value(daily))<=0)){message("Choose a positive maximum discount and daily limit.");return;}
            fetch(route("checkout"),json("revision",o.optInt("revision"),"fee",paise(fee),"percent",Integer.parseInt(value(percent)),
                "minimum",paise(minimum),"cap",paise(cap),"daily",Integer.parseInt(value(daily))),r->menu());
        });
    }
    void counters(JSONObject o){
        page("Counter links",this::menu);
        String code=o.optString("code");LinearLayout c=card();
        EditText name=field(c,"Counter label","",false);
        button(c,"Create QR",true,()->fetch(route("counter-qr"),json("action","create","menu_code",code,"label",value(name)),r->menu()));
        for(JSONObject row:rows(array(o,"counters"))){
            String key=row.optString("code");LinearLayout slot=card();title(slot,row.optString("label"));
            button(slot,"Show QR",false,()->qr(key));
            button(slot,"Revoke link",false,()->confirm("Permanently disable this counter QR?",()->fetch(route("counter-qr"),
                json("menu_code",code,"action","revoke","code",key),r->menu())));
        }
        button(content,"Unpublish menu",false,()->confirm("Disable ordering and invalidate all current QR links?",
            ()->fetch(route("qr"),json("enabled",false),r->menu())));
    }
    void qr(String code){
        page("Scan to order",this::menu);
        String url=Api.WEB+"/s/"+code;LinearLayout c=card();title(c,shop.optString("name"));
        try{
            var matrix=new com.google.zxing.qrcode.QRCodeWriter().encode(url,com.google.zxing.BarcodeFormat.QR_CODE,600,600);
            int[] pixels=new int[360000];
            for(int y=0;y<600;y++)for(int x=0;x<600;x++)pixels[y*600+x]=matrix.get(x,y)?INK:Color.WHITE;
            ImageView image=new ImageView(this);image.setContentDescription("Order QR code");
            image.setImageBitmap(Bitmap.createBitmap(pixels,600,600,Bitmap.Config.ARGB_8888));image.setAdjustViewBounds(true);
            c.addView(image,-1,-2);
        }catch(Exception e){message("QR unavailable. Share the menu link.");}
        button(c,"Share menu link",true,()->startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND)
            .setType("text/plain").putExtra(Intent.EXTRA_TEXT,url),"Share menu")));
    }
    CheckBox toggle(LinearLayout c,String text,boolean checked){
        CheckBox b=new CheckBox(this);b.setText(text);b.setTextColor(INK);b.setChecked(checked);c.addView(b);return b;
    }
    String value(EditText e){return e.getText().toString().trim();}
    void category(JSONObject o){
        page("Category",this::menu);LinearLayout c=card();
        EditText name=field(c,"Category name",o.optString("name"),false);
        CheckBox active=toggle(c,"Visible",o.optBoolean("active"));
        JSONArray schedule=array(o,"schedule");
        CheckBox[] removed=new CheckBox[schedule.length()];
        for(int i=0;i<schedule.length();i++){
            JSONObject window=schedule.optJSONObject(i);if(window==null)continue;
            StringBuilder labels=new StringBuilder();
            JSONArray dates=array(window,"days");String[] names={"Mon","Tue","Wed","Thu","Fri","Sat","Sun"};
            for(int d=0;d<dates.length();d++){int n=dates.optInt(d);if(n>=0&&n<7)labels.append(names[n]).append(" ");}
            removed[i]=toggle(c,"Remove "+labels+window.optString("opens")+" – "+window.optString("closes"),false);
        }
        LinearLayout times=card();title(times,"Menu schedule");
        note(times,"Without any time windows the category follows shop hours.");
        CheckBox add=toggle(times,"Add a time window",false);
        EditText from=field(times,"From · IST","07:00",false),until=field(times,"Until · IST","11:00",false);
        CheckBox[] days=days(times,json());
        button(content,"Save category",true,()->{
            JSONArray windows=new JSONArray();
            for(int i=0;i<removed.length;i++)if(removed[i]!=null&&!removed[i].isChecked())windows.put(schedule.opt(i));
            if(add.isChecked())windows.put(json("opens",value(from),"closes",value(until),"days",checked(days)));
            fetch(route("menu"),json("id",o.optString("id"),"kind","category","name",value(name),
                "revision",o.optInt("revision"),"active",active.isChecked(),"schedule",windows),r->menu());
        });
    }
    String photoPath;
    final androidx.activity.result.ActivityResultLauncher<String> chooseProductPhoto=registerForActivityResult(
        new androidx.activity.result.contract.ActivityResultContracts.GetContent(),uri->{
            String path=photoPath;photoPath=null;
            if(uri==null||path==null||!"content".equals(uri.getScheme())||shop==null||!path.startsWith(route("photo")+"&"))return;
            confirm("Upload this product photo? It will be visible on your published menu.",()->run(()->{
                try(var stream=getContentResolver().openInputStream(uri)){
                    return api.upload(path,getContentResolver().getType(uri),stream);
                }
            },o->menu()));
        });
    void showPhoto(LinearLayout parent,String path,String description){
        button(parent,"View photo",false,()->run(()->(Bitmap)api.call(path,null),image->{
            if(image==null){message("Photo unavailable.");return;}
            ImageView preview=new ImageView(this);preview.setImageBitmap(image);
            preview.setAdjustViewBounds(true);preview.setContentDescription(description);
            new AlertDialog.Builder(this).setTitle(description).setView(preview).setPositiveButton("Close",null).show();
        }));
    }
    void product(JSONObject o,JSONObject stock){
        page("Product",this::menu);LinearLayout c=card();
        EditText name=field(c,"Item name",o.optString("name"),false);
        EditText tamil=field(c,"Tamil name",o.optString("tamil"),false);
        EditText price=field(c,"Price in rupees",BigDecimal.valueOf(o.optLong("price_paise"),2).toPlainString(),true);
        EditText grams=field(c,"Weight in grams · optional",Register.text(o,"weight_grams"),true);
        CheckBox active=toggle(c,"Show in menu",o.optBoolean("active")),available=toggle(c,"Available",o.optBoolean("available"));
        button(c,"Save product",true,()->{
            if(!value(grams).isEmpty()&&!value(grams).matches("[1-9][0-9]{0,6}")){message("Enter a whole weight in grams.");return;}
            if(paise(price)<1||value(name).isEmpty()){message("Check name and price.");return;}
            fetch(route("menu"),json("id",o.optString("id"),"kind","product","name",value(name),"tamil",value(tamil),
                "revision",o.optInt("revision"),"category_id",o.optString("category_id"),"parent_id",o.opt("parent_id"),
                "weight_grams",value(grams).isEmpty()?JSONObject.NULL:Integer.parseInt(value(grams)),"active",active.isChecked(),"available",available.isChecked(),"price_paise",paise(price)),r->menu());
        });
        if(o.optInt("revision")>0){
            LinearLayout photo=card();title(photo,"Product photo");
            String path=route("photo")+"&product_id="+o.optString("id")+"&revision="+o.optInt("revision");
            if(!o.isNull("image_id")){
                showPhoto(photo,route("photo")+"&image_id="+o.optString("image_id"),o.optString("name"));
                button(photo,"Remove photo",false,()->confirm("Remove this photo?",()->fetch(path+"&remove=true",json(),r->menu())));
            }
            button(photo,"Choose photo",false,()->{
                photoPath=path;
                try{chooseProductPhoto.launch("image/*");}catch(ActivityNotFoundException ex){photoPath=null;message("No image picker available.");}
            });
            note(photo,"Save product changes before changing the photo. JPEG, PNG or WebP up to 5 MB.");
            LinearLayout stockCard=card();
            EditText units=field(stockCard,"Stock units · blank for unlimited",stock==null||stock.isNull("units")?"":stock.optString("units"),true);
            button(stockCard,"Update stock only",false,()->{
                String n=value(units);if(!n.matches("[0-9]{0,6}")){message("Enter whole units.");return;}
                fetch(route("stock"),json("id",o.optString("id"),"units",n.isEmpty()?JSONObject.NULL:Integer.parseInt(n),
                    "revision",stock==null?0:stock.optInt("revision")),r->menu());
            });
        }
    }
    void sales(int n){new Register(this).view(n,0,0,0,"");}
    void finance(int offset){new Business(this).finance(offset);}
    void customers(int offset,int cases,String segment){new Business(this).customers(offset,cases,segment);}
    void campaigns(int offset){new Business(this).campaigns(offset);}
    void whatsapp(){new Business(this).whatsapp();}
    void subscription(){
        page("Subscription",this::home);
        fetch(route("subscription"),json("action","list"),o->{
            LinearLayout c=card();title(c,o.optString("access","Access"));
            note(c,"Credits   "+o.optInt("credits")+"   ·   Reserved   "+o.optInt("reserved"));
            if(!o.isNull("name"))note(c,o.optString("name")+" · "+o.optString("phase"));
            if(!o.isNull("until"))note(c,"Until "+o.optString("until"));
            if(!o.isNull("id")&&o.optString("phase").equals("trial"))button(c,"End trial",false,()->confirm(
                "End access immediately? All unused credits expire and the trial cannot restart.",
                ()->fetch(route("subscription"),json("action","cancel","id",o.optString("id")),r->subscription())));
            for(JSONObject plan:rows(array(o,"plans"))){
                LinearLayout row=card();title(row,plan.optString("name"));
                note(row,money(plan.optLong("paise"))+" / month · "+plan.optInt("credits")+" credits");
                if(o.isNull("id")&&!o.optBoolean("used")&&plan.optInt("trial")>0)
                    button(row,"Start "+plan.optInt("trial")+" day trial",false,()->confirm("Use your one-time trial?",
                        ()->fetch(route("subscription"),json("action","trial","id",plan.optString("id")),r->subscription())));
            }
        });
    }
    void staff(){
        page("Staff access",this::home);
        LinearLayout c=card();EditText email=field(c,"Staff Google email","",false);
        String[] roles={"cashier","kitchen","manager","accountant"};
        Spinner role=new Spinner(this);role.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,roles));
        c.addView(role,-1,dp(56));
        button(c,"Create private invitation",true,()->{
            String selected=roles[role.getSelectedItemPosition()],address=value(email);
            confirm("Invite "+address+" as "+selected+"?",()->fetch("shops/invite",
                json("id",id(),"email",address,"role",selected),o->{
                    page("Private invitation",this::staff);LinearLayout box=card();
                    note(box,"Share only with the invited account. Long press the code to copy it.");
                    label(box,o.optString("code"),17,INK,true).setTextIsSelectable(true);
                }));
        });
        String sid=id();
        run(()->(JSONArray)api.call("shops/staff",json("id",sid,"action","list")),a->{
            for(JSONObject member:rows(a)){
                LinearLayout line=card();boolean pending=member.optBoolean("pending");
                title(line,member.optString("role")+(pending?" · Pending":" · Active"));
                note(line,member.optString("hint","Staff")+"    "+member.optString("id").substring(0,Math.min(8,member.optString("id").length())));
                String verb=pending?"Cancel invite":"Remove access";
                button(line,verb,false,()->confirm(verb+" for "+member.optString("hint","staff")+"?",()->run(
                    ()->api.call("shops/staff",json("action",pending?"cancel":"revoke","access",member.optString("id"),"id",sid)),r->staff())));
            }
        });
    }
}
