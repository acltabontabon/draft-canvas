package com.shop.orders.config;

import java.time.Clock;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class ClockConfig {

    @Bean
    public Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    @ConditionalOnProperty(prefix = "shop.audit", name = "enabled", havingValue = "true")
    public AuditTrail auditTrail(Clock clock) {
        return new AuditTrail(clock);
    }
}
