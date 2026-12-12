package com.shop.extra;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.Configuration;

@Configuration
@ComponentScan("com.shop.shared")
public class ExtraConfig {

    @Bean
    public Limits limits() {
        return new Limits(3);
    }

    public record Limits(int perMinute) {
    }
}
