package com.shop.notify.use;

import com.shop.notify.channel.Notifier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class ByName {

    @Autowired
    private Notifier emailNotifier;
}
