package com.shop.orders.web;

import java.util.List;

/** A request body: not a part of the application, and never reported. */
public record PlaceOrderRequest(String customer, List<String> lines) {
}
