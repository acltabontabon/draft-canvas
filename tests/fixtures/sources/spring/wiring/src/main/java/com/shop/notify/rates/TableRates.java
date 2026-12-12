package com.shop.notify.rates;

import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Service;

@Service
@Primary
public class TableRates implements ShippingRates {

    @Override
    public long rate(String country) {
        return 5;
    }
}
