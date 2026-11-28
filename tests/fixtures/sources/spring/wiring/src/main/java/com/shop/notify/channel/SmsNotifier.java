package com.shop.notify.channel;

import org.springframework.stereotype.Component;

@Component("sms")
public class SmsNotifier implements Notifier {

    @Override
    public void send(String to, String text) {
    }
}
