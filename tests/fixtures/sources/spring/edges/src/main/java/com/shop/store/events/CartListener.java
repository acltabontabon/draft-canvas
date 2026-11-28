package com.shop.store.events;

import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
public class CartListener {

    @EventListener(Publisher.CartEmptied.class)
    public void emptied() {
    }

    @TransactionalEventListener
    public void committed(Publisher.CartEmptied event) {
    }

    @Scheduled(fixedRate = 60000)
    public void sweep() {
    }
}
