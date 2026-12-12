package com.shop.store.events;

public interface Channels {

    String STOCK = "stock.";
    String RESERVED = STOCK + "reserved";
    String DEAD_LETTERS = RESERVED + ".dlq";
}
