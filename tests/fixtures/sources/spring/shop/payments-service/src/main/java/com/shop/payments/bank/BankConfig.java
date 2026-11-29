package com.shop.payments.bank;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.support.RestClientAdapter;
import org.springframework.web.service.invoker.HttpServiceProxyFactory;

@Configuration
public class BankConfig {

    @Bean
    public RatesApi ratesApi() {
        RestClient client = RestClient.builder().baseUrl("https://rates.bank.example").build();
        return HttpServiceProxyFactory.builderFor(RestClientAdapter.create(client)).build().createClient(RatesApi.class);
    }
}
