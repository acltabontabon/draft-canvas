package com.shop.orders.config;

import java.time.Clock;

/** Made by a bean method, not found by scanning: it carries no stereotype. */
public class AuditTrail {

    private final Clock clock;

    public AuditTrail(Clock clock) {
        this.clock = clock;
    }
}
