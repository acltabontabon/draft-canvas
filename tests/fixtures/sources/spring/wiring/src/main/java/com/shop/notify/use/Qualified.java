package com.shop.notify.use;

import com.shop.notify.channel.Notifier;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

@Service
public class Qualified {

    private final Notifier notifier;

    public Qualified(@Qualifier("sms") Notifier notifier) {
        this.notifier = notifier;
    }
}
