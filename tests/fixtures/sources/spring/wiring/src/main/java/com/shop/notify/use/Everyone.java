package com.shop.notify.use;

import com.shop.notify.channel.Notifier;
import java.util.List;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class Everyone {

    private static final String SENDER = "shop";

    private final List<Notifier> notifiers;
    private final Optional<com.shop.notify.rates.ShippingRates> rates;
    private final int retries = 3;
    private String lastError;
}
