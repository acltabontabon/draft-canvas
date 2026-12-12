package com.shop.notify.sms;

import org.springframework.stereotype.Service;

/** Asks for the `Template` of its own package, with no import. */
@Service
public class SmsText {

    private final Template template;

    SmsText(Template template) {
        this.template = template;
    }
}
