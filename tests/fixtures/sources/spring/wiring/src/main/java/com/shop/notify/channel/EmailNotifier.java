package com.shop.notify.channel;

import org.springframework.stereotype.Component;

@Component
public class EmailNotifier implements Notifier {

    @Override
    public void send(String to, String text) {
    }
}
