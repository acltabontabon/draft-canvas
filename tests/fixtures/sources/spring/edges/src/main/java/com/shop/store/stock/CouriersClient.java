package com.shop.store.stock;

import org.springframework.cloud.openfeign.FeignClient;

/** No address: it is found by its name, wherever names are looked up when it runs. */
@FeignClient("couriers")
public interface CouriersClient {
}
