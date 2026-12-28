package in.billkart.merchant.nativeapp;

import android.widget.*;
import java.util.*;
import org.json.*;
import static in.billkart.merchant.nativeapp.Api.json;
import static in.billkart.merchant.nativeapp.Main.*;

final class Business {
    final Main m;
    Business(Main screen){m=screen;}

    void finance(int offset){
        m.page("Finance",m::home);
        Runnable refresh=()->finance(offset);
        m.button(m.content,"Refresh collections",false,refresh);
        m.fetch(m.route("finance")+"&offset="+offset,null,o->{
            LinearLayout c=m.card();m.title(c,"Gross   "+m.money(o.optLong("gross")));
            for(String key:new String[]{"cash","upi","card","external_upi","external_card","fees","refunds","settled"})
                m.note(c,key.replace('_',' ')+"   "+m.money(o.optLong(key)));
            m.note(c,o.optInt("alerts")+" reconciliation alerts");
            for(JSONObject p:rows(array(o,"payouts")))m.note(c,"Payout "+p.optString("batch_suffix")+" · "+m.money(p.optLong("net")));
            for(JSONObject row:rows(array(o,"orders"))){
                LinearLayout line=m.card();String ref=row.optString("reference"),method=row.optString("method");
                m.title(line,ref+" · "+m.money(row.optLong("total")));
                m.note(line,method.replace('_',' ')+"  ·  Refunded "+m.money(row.optLong("refunded")));
                if(!row.isNull("issue"))m.note(line,row.optString("issue"));
                long balance=row.optLong("total")-row.optLong("refunded")-row.optLong("reserved");
                if(m.owner()&&row.optLong("reserved")==0&&balance>0&&method.equals("cash")&&!row.isNull("received_at")){
                    m.button(line,"Record cash refund",false,()->{
                        m.page("Cash refund · "+ref,refresh);LinearLayout box=m.card();
                        EditText amount=m.field(box,"Amount returned",Register.decimal(balance),true);
                        Spinner reason=m.select(box,"Reason","return","return","duplicate","service","cancelled");
                        m.button(box,"Review refund",true,()->{
                            long n=m.paise(amount);if(n<=0||n>balance){m.message("Check remaining balance.");return;}
                            JSONObject payload=json("reference",ref,"balance",balance,"amount",n,"reason",m.selected(reason),
                                "method","cash","cash_returned",true,"request_id",UUID.randomUUID().toString());
                            m.confirm("Already returned "+m.money(n)+" in cash to the customer?",()->m.fetch(m.route("refund"),payload,r->refresh.run()));
                        });
                    });
                }
            }
            if(offset>0)m.button(m.content,"Previous",false,()->finance(offset-40));
            if(offset+40<o.optInt("count"))m.button(m.content,"Next",false,()->finance(offset+40));
            if(array(o,"journal").length()>0)m.title(m.content,"Journal");
            for(JSONObject e:rows(array(o,"journal")))m.note(m.content,e.optString("reference")+" · "+e.optString("kind")+" · "+m.money(e.optLong("amount")));
        });
    }
    void customers(int offset,int cases,String segment){
        m.page("Customers",m::home);String path=m.route("crm");
        LinearLayout filter=m.card();Spinner group=m.select(filter,"Visits",segment,"all","first","repeat","recent");
        m.button(filter,"Show customers",false,()->customers(0,0,m.selected(group)));
        m.fetch(path,json("action","list","segment",segment,"offset",offset,"case_offset",cases),o->{
            LinearLayout c=m.card();m.title(c,o.optInt("profiles")+" profiles");
            m.note(c,o.optInt("visits")+" visits  ·  "+o.optInt("repeat")+" returning customers");
            if(!o.optBoolean("canProfiles"))m.note(c,"Detailed profiles require plan access.");
            for(JSONObject row:rows(array(o,"rows")))m.note(c,row.optInt("visits")+" visits · "+Register.text(row,"latest")+(row.optBoolean("offers")?" · Offers allowed":""));
            if(offset>0)m.button(c,"Previous profiles",false,()->customers(offset-40,cases,segment));
            if(offset+40<o.optInt("matching"))m.button(c,"More profiles",false,()->customers(offset+40,cases,segment));
            m.title(m.content,"Privacy requests · "+o.optInt("caseCount"));
            for(JSONObject row:rows(array(o,"cases"))){
                LinearLayout line=m.card();m.note(line,row.optString("stamp"));
                if(!row.isNull("resolved")){m.note(line,"Resolved");continue;}
                String action=row.isNull("reviewed")?"review":"resolve";
                m.button(line,"Mark as "+(action.equals("review")?"reviewed":"resolved"),false,()->m.confirm("Confirm "+action+" for this request?",
                    ()->m.fetch(path,json("action",action,"case",row.optString("id")),r->customers(offset,cases,segment))));
            }
            if(cases>0)m.button(m.content,"Previous requests",false,()->customers(offset,cases-40,segment));
            if(cases+40<o.optInt("caseCount"))m.button(m.content,"More requests",false,()->customers(offset,cases+40,segment));
        });
    }
    void campaigns(int offset){
        m.page("Campaigns",m::home);String path=m.route("campaigns");
        m.fetch(path,json("action","list","offset",offset),o->{
            LinearLayout c=m.card();m.title(c,o.optInt("eligible")+" eligible customers");
            m.note(c,o.optInt("available")+" credits available · No messages sent from here.");
            if(o.optBoolean("halted"))m.note(c,"Campaign requests paused");
            else m.button(c,"Request a campaign",true,()->{
                m.page("Campaign request",()->campaigns(offset));LinearLayout form=m.card();
                EditText template=m.field(form,"Marketing template name","",false);
                EditText date=m.field(form,"Date · YYYY-MM-DD","",false),time=m.field(form,"Time · HH:mm IST","",false);
                EditText cap=m.field(form,"Recipient limit","",true);
                m.button(form,"Request review",true,()->{
                    if(!m.value(cap).matches("[1-9][0-9]{0,3}")){m.message("Choose 1 to 1000 recipients.");return;}
                    JSONObject payload=json("action","request","id",UUID.randomUUID().toString(),"template",m.value(template),
                        "scheduled",m.value(date)+"T"+m.value(time)+":00+05:30","cap",Integer.parseInt(m.value(cap)));
                    m.confirm("Submit this request for admin review?",()->m.fetch(path,payload,r->campaigns(0)));
                });
            });
            for(JSONObject row:rows(array(o,"rows"))){
                LinearLayout line=m.card();m.title(line,row.optString("template"));String status=row.optString("status");
                m.note(line,status+" · "+row.optString("scheduled")+" · Limit "+row.optInt("cap"));
                if(Arrays.asList("requested","approved","reserved").contains(status))
                    m.button(line,"Stop",false,()->m.confirm("Stop this campaign?",()->m.fetch(path,json("action","stop","id",row.optString("id")),r->campaigns(offset))));
            }
            if(offset>0)m.button(m.content,"Previous",false,()->campaigns(offset-25));
            if(o.optJSONObject("totals")!=null&&offset+25<o.optJSONObject("totals").optInt("total"))m.button(m.content,"Next",false,()->campaigns(offset+25));
        });
    }
    void whatsapp(){
        m.page("WhatsApp",m::home);m.button(m.content,"Refresh",false,this::whatsapp);
        m.fetch(m.route("whatsapp"),json(),o->{
            LinearLayout c=m.card();m.title(c,o.optBoolean("enabled")?"Order updates enabled":"Order updates off");
            for(JSONObject t:rows(array(o,"templates")))m.note(c,t.optString("name")+(t.optBoolean("approved")?" · Approved":" · Unavailable"));
            m.title(m.content,"Delivery history");
            if(array(o,"rows").length()==0)m.note(m.content,"No delivery activity yet.");
            for(JSONObject r:rows(array(o,"rows")))m.note(m.content,r.optString("ref")+" · "+r.optString("kind")+" · "+r.optString("status"));
        });
    }
}
