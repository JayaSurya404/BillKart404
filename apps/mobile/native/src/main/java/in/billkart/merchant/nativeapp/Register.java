package in.billkart.merchant.nativeapp;

import android.widget.*;
import java.util.*;
import org.json.*;
import static in.billkart.merchant.nativeapp.Api.json;
import static in.billkart.merchant.nativeapp.Main.*;

final class Register {
    private final Main m;
    private final String path;
    private final Map<String,Integer> quantities=new LinkedHashMap<>();
    private final Map<String,JSONObject> products=new LinkedHashMap<>();
    private final String pending;
    Register(Main main){
        m=main;path=m.route("billing");pending="register:"+m.id();
    }
    private void move(LinearLayout p,int index,boolean more,Runnable previous,Runnable next){
        if(index>0)m.button(p,"Previous",false,previous);
        if(more)m.button(p,"Next",false,next);
    }
    void view(int docs,int items,int turns,int drawer,String query){
        m.page("Billing & services",m::home);
        Runnable refresh=()->view(docs,items,turns,drawer,query);
        m.button(m.content,"Refresh register",false,refresh);
        JSONObject pages=json("docs",docs,"items",items,"turns",turns,"drawer",drawer);
        m.fetch(path,json("action","view","pages",pages,"query",query),o->{
            Runnable overview=()->m.sales(0);
            JSONObject cash=o.optJSONObject("drawer"), totals=o.optJSONObject("totals"),closing=o.optJSONObject("closing");
            if(cash==null||totals==null||closing==null){m.message("Refresh the register.");return;}
            int size=o.optInt("size",40);
            LinearLayout c=m.card();m.title(c,o.optString("day")+"  ·  IST");
            for(String mode:new String[]{"cash","external_upi","external_card","test_upi","test_card"})
                m.note(c,mode.replace('_',' ')+"   "+m.money(closing.optLong(mode)));
            m.title(c,"Expected cash   "+m.money(cash.optLong("expected")));
            m.button(c,"Cash drawer",false,()->drawer(o,cash,totals,drawer,size,overview));
            if(m.api.prefs.contains(pending)){
                m.note(c,"Check the previous request before recording another sale.");
                m.button(c,"Recover bill",true,()->m.run(()->new JSONObject(m.api.read(pending)),this::post));
            }
            LinearLayout list=m.card();m.title(list,"New bill");
            EditText search=m.field(list,"Name, SKU or barcode",query,false);
            m.button(list,"Search",false,()->view(0,0,0,0,m.value(search)));
            Button review=m.button(list,"Review bill",true,this::review);
            review.setText(m.getString(R.string.review_count,quantities.size()));
            for(JSONObject item:rows(array(o,"items"))){
                String id=item.optString("id");products.put(id,item);
                int unit=Math.max(1,item.optInt("weight_grams"));
                boolean grams=item.optInt("weight_grams")>0;
                LinearLayout row=m.card();
                m.title(row,item.optString("name")+"  "+m.money(item.optLong("price_paise")));
                m.note(row,(grams?unit+" g":"Per unit")+(item.isNull("units")?"":" · Stock "+item.optInt("units")));
                if(item.optBoolean("active")&&item.optBoolean("available")){
                    EditText qty=m.field(row,grams?"Grams":"Units",String.valueOf(quantities.getOrDefault(id,unit)),true);
                    m.button(row,"Add or update quantity",true,()->{
                        String n=m.value(qty);
                        if(!n.matches("[0-9]{1,7}")||Integer.parseInt(n)>1000000){m.message("Enter whole units or grams up to 1000000.");return;}
                        int amount=Integer.parseInt(n);
                        if(amount==0)quantities.remove(id);else quantities.put(id,amount);
                        review.setText(m.getString(R.string.review_count,quantities.size()));m.message(item.optString("name")+" · "+amount+(grams?" g":" units")+" in bill");
                    });
                }else m.note(row,"Unavailable");
                m.button(row,"Stock, codes & tax",false,()->stock(item,refresh));
            }
            move(m.content,items,o.optBoolean("more_items"),()->view(docs,items-1,turns,drawer,query),()->view(docs,items+1,turns,drawer,query));
            if(!quantities.isEmpty())m.button(m.content,"Review bill",true,this::review);
            m.title(m.content,"Service tokens");
            for(JSONObject t:rows(array(o,"turns"))){
                LinearLayout line=m.card();String stage=t.optString("stage");
                m.title(line,"#"+t.optInt("token")+" · "+stage);m.note(line,t.optString("number"));
                String[] next=stage.equals("waiting")?new String[]{"serving","skipped"}:stage.equals("serving")?new String[]{"done","skipped"}:new String[]{"waiting"};
                for(String target:next)m.button(line,"Mark "+target,false,()->m.confirm("Move token to "+target+"?",()->
                    m.fetch(path,json("action","turn","number",t.optString("number"),"revision",t.optInt("revision"),"stage",target),r->refresh.run())));
            }
            move(m.content,turns,(turns+1)*size<totals.optInt("turns"),()->view(docs,items,turns-1,drawer,query),()->view(docs,items,turns+1,drawer,query));
            m.title(m.content,"Bills and credits");
            for(JSONObject d:rows(array(o,"docs"))){
                String number=d.optString("number");
                m.shortcut(m.content,number+"   "+m.money(d.optLong("total")),d.optString("payment")+" · Tax "+m.money(d.optLong("tax")),
                    ()->m.fetch(path,json("action","view","number",number),doc->paper(doc,refresh)));
            }
            move(m.content,docs,(docs+1)*size<totals.optInt("docs"),()->view(docs-1,items,turns,drawer,query),()->view(docs+1,items,turns,drawer,query));
        });
    }
    private void stock(JSONObject item,Runnable previous){
        m.page(item.optString("name"),previous);LinearLayout c=m.card();
        EditText sku=m.field(c,"SKU",text(item,"sku"),false),barcode=m.field(c,"Barcode",text(item,"barcode"),false),
            hsn=m.field(c,"HSN",text(item,"hsn"),false),rate=m.field(c,"GST %",item.isNull("rate")?"":decimal(item.optLong("rate")),true);
        m.button(c,"Save tax & codes",true,()->m.fetch(path,json("action","setup","id",item.optString("id"),
            "revision",item.optInt("revision"),"sku",m.value(sku),"barcode",m.value(barcode),"hsn",m.value(hsn),
            "rate",m.value(rate).isEmpty()?JSONObject.NULL:m.paise(rate)),o->previous.run()));
        LinearLayout adjust=m.card();
        EditText delta=m.field(adjust,"Signed stock change (whole units)","",false);
        Spinner reason=m.select(adjust,"Reason","delivery","delivery","damage","count","return");
        m.button(adjust,"Adjust stock",true,()->{
            if(!m.value(delta).matches("-?[1-9][0-9]{0,5}")){m.message("Use a positive or negative whole number.");return;}
            m.confirm("Change stock by "+m.value(delta)+"?",()->m.fetch(path,json("action","adjust","id",item.optString("id"),
                "revision",item.optInt("stock_rev"),"delta",Integer.parseInt(m.value(delta)),"reason",m.selected(reason)),o->previous.run()));
        });
    }
    static String decimal(long amount){return java.math.BigDecimal.valueOf(amount,2).toPlainString();}
    static String text(JSONObject o,String key){return o.isNull(key)?"":o.optString(key);}
    private void review(){
        if(quantities.isEmpty()||quantities.size()>30){m.message("Choose between 1 and 30 items.");return;}
        if(m.api.prefs.contains(pending)){m.message("Recover the previous bill first.");return;}
        Runnable previous=()->view(0,0,0,0,"");
        m.page("Review bill",previous);JSONArray lines=new JSONArray();
        for(String id:new ArrayList<>(quantities.keySet())){
            JSONObject p=products.get(id);int count=quantities.get(id);
            LinearLayout row=m.card();m.title(row,p.optString("name"));
            m.note(row,count+(p.optInt("weight_grams")>0?" g":" units"));
            m.button(row,"Remove",false,()->{quantities.remove(id);if(quantities.isEmpty())previous.run();else review();});
            lines.put(json("id",id,"qty",count));
        }
        LinearLayout c=m.card();Spinner method=m.select(c,"Payment method","cash","cash","external_upi","external_card");
        CheckBox service=m.toggle(c,"Issue service token",false);
        m.button(c,"Verify total",true,()->{
            JSONObject payload=json("action","sale","lines",lines,"request",UUID.randomUUID().toString(),
                "payment",m.selected(method),"service",service.isChecked());
            m.fetch(path,payload,doc->verify(doc,payload,this::review));
        });
    }
    private void details(JSONObject doc){
        LinearLayout c=m.card();
        for(JSONObject l:rows(array(doc,"lines"))){
            m.note(c,l.optString("name")+" · "+l.optInt("qty")+(l.optInt("grams")>0?" g":" units")+"   "+m.money(l.optLong("total")));
        }
        m.note(c,"Tax included   "+m.money(doc.optLong("tax")));
        m.title(c,"Total   "+m.money(doc.optLong("total")));
        m.note(c,doc.optString("payment").replace('_',' '));
    }
    private void verify(JSONObject doc,JSONObject payload,Runnable previous){
        boolean credit="credit".equals(payload.optString("action"));
        if(doc.isNull("quote")||doc.isNull("total")){m.message("Refresh before continuing.");return;}
        try{payload.put("confirm",doc.getString("quote"));}catch(JSONException e){return;}
        m.page(credit?"Review credit":"Confirm receipt",previous);details(doc);
        String action=credit?"I returned the amount":"I received the amount";
        m.note(m.content,"Records a payment at the counter. No money is moved online.");
        m.button(m.content,action,true,()->m.confirm(action+" · "+m.money(doc.optLong("total"))+"?",()->post(payload)));
    }
    private void post(JSONObject data){
        m.run(()->{
            String saved=m.api.read(pending);
            if(saved!=null&&!saved.equals(data.toString()))throw new Api.Failure("Recover the previous bill first.");
            m.api.save(pending,data.toString());
            try{
                JSONObject doc=(JSONObject)m.api.call(path,data);
                if(!doc.isNull("number"))m.api.prefs.edit().remove(pending).apply();
                return doc;
            }catch(Api.Failure ex){
                if(ex.status==409||ex.status==422)m.api.prefs.edit().remove(pending).apply();
                throw ex;
            }
        },doc->{quantities.clear();paper(doc,()->m.sales(0));});
    }
    private void paper(JSONObject doc,Runnable previous){
        m.page(doc.optString("number"),previous);
        JSONObject seller=doc.optJSONObject("seller");
        if(seller!=null){m.title(m.content,seller.optString("name"));m.note(m.content,seller.optString("address")+" "+seller.optString("pin"));}
        m.note(m.content,doc.optString("issued"));
        if(!doc.isNull("token"))m.title(m.content,"Token #"+doc.optInt("token"));
        details(doc);
        if(doc.isNull("original")&&!m.api.prefs.contains(pending)){
            m.button(m.content,"Review return",false,()->{
                String number=doc.optString("number");
                m.fetch(path,json("action","credit_preview","original",number),preview->{
                    m.page("Return items",()->paper(doc,previous));
                    LinearLayout c=m.card();Map<String,EditText> inputs=new LinkedHashMap<>();
                    for(JSONObject l:rows(array(preview,"lines")))inputs.put(l.optString("id"),m.field(c,l.optString("name")+" · return quantity",l.optString("qty"),true));
                    Spinner reason=m.select(c,"Reason","return","return","error","cancelled");
                    m.note(c,"Adjust returned stock separately.");
                    m.button(c,"Calculate credit",true,()->{
                        JSONArray lines=new JSONArray();
                        for(String id:inputs.keySet()){
                            String value=m.value(inputs.get(id));
                            if(!value.matches("[0-9]{1,7}")){m.message("Enter whole quantities.");return;}
                            if(Integer.parseInt(value)>0)lines.put(json("id",id,"qty",Integer.parseInt(value)));
                        }
                        if(lines.length()==0){m.message("Choose an item to return.");return;}
                        JSONObject data=json("action","credit","original",number,"request",UUID.randomUUID().toString(),"returned",true,
                            "lines",lines,"reason",m.selected(reason));
                        m.fetch(path,json("action","credit_preview","original",number,"lines",lines),quote->verify(quote,data,()->paper(doc,previous)));
                    });
                });
            });
        }
    }
    private void drawer(JSONObject o,JSONObject cash,JSONObject totals,int page,int size,Runnable previous){
        m.page("Cash drawer",previous);LinearLayout c=m.card();
        long expected=cash.optLong("expected");m.title(c,"Expected "+m.money(expected));
        Spinner kind=m.select(c,"Entry","count","count","float","in","out","deposit");
        EditText amount=m.field(c,"Amount in rupees","",true);
        m.button(c,"Record entry",true,()->{
            long value=m.paise(amount);String k=m.selected(kind);
            if(value<0||(value==0&&!k.equals("count"))){m.message("Check amount.");return;}
            JSONObject data=json("action","drawer","kind",k,"request",UUID.randomUUID().toString(),"amount",value,
                "day",o.optString("day"),"expected",expected,"revision",totals.optInt("drawer"));
            m.confirm("Record "+k+" of "+m.money(value)+"?",()->m.fetch(path,data,r->previous.run()));
        });
        for(JSONObject e:rows(array(cash,"entries")))m.note(m.content,e.optString("kind")+" · "+m.money(e.optLong("amount"))+" · "+e.optString("recorded"));
        move(m.content,page,(page+1)*size<totals.optInt("drawer"),()->view(0,0,0,page-1,""),()->view(0,0,0,page+1,""));
    }
}
