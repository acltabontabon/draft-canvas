package com.shop.notify.use;

import com.shop.notify.channel.Notifier;
import org.springframework.stereotype.Service;

/** Two notifiers are declared and nothing here says which: more than one fits. */
@Service
public class Ambiguous {

    private final Notifier notifier;

    public Ambiguous(Notifier notifier) {
        this.notifier = notifier;
    }
}
