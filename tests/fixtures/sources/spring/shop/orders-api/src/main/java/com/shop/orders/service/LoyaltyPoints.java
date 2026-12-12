package com.shop.orders.service;

import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class LoyaltyPoints {

    @EventListener
    public void on(OrderPlaced event) {
        // points are added here
    }

    @Scheduled(cron = "0 0 3 * * *")
    public void expire() {
        // points that are too old are dropped here
    }
}
