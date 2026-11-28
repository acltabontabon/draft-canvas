package com.shop.fulfilment.shipping;

import org.springframework.modulith.events.ApplicationModuleListener;
import org.springframework.stereotype.Service;

@Service
public class Labels {

    @ApplicationModuleListener
    void on(Packed event) {
    }

    public record Packed(String orderId) {
    }
}
