package com.shop.notify.rates;

import org.springframework.stereotype.Service;

@Service
public class CarrierRates implements ShippingRates {

    @Override
    public long rate(String country) {
        return 7;
    }
}
