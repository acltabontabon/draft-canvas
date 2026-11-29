package com.shop.orders.service;

/** An application event: published and listened for inside one application. */
public record OrderPlaced(Long orderId) {
}
