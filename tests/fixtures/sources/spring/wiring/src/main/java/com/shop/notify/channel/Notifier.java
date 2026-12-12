package com.shop.notify.channel;

public interface Notifier {

    void send(String to, String text);
}
