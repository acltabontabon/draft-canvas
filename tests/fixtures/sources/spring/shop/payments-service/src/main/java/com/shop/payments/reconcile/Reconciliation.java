package com.shop.payments.reconcile;

import com.shop.payments.charge.ChargeRepository;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

@Component
public class Reconciliation {

    private final ChargeRepository charges;
    private final RestTemplate rest = new RestTemplate();

    public Reconciliation(ChargeRepository charges) {
        this.charges = charges;
    }

    @Scheduled(fixedDelayString = "PT15M")
    public void run() {
        String url = System.getenv("LEDGER_URL") + "/reconcile";
        rest.postForObject(url, charges.count(), Void.class);
    }
}
