package com.shop.notify.use;

import com.example.audit.AuditLog;
import com.shop.notify.rates.ShippingRates;
import com.shop.notify.text.Template;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class TwoConstructors {

    private final ShippingRates rates;
    private final Template template;
    private AuditLog audit;

    public TwoConstructors() {
        this(null, null);
    }

    @Autowired
    public TwoConstructors(ShippingRates rates, Template template) {
        this.rates = rates;
        this.template = template;
    }

    @Autowired
    public void setAudit(AuditLog audit) {
        this.audit = audit;
    }
}
