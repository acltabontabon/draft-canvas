package com.shop.orders.web;

import com.shop.orders.domain.Order;
import com.shop.orders.service.OrderService;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/orders")
public class OrdersController {

    private final OrderService orders;

    public OrdersController(OrderService orders) {
        this.orders = orders;
    }

    @GetMapping
    public List<Order> list() {
        return orders.all();
    }

    @GetMapping("/{id}")
    public Order get(@PathVariable Long id) {
        return orders.find(id);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Order place(@RequestBody PlaceOrderRequest request) {
        return orders.place(request.customer(), request.lines());
    }

    @DeleteMapping({"/{id}", "/{id}/cancel"})
    public void cancel(@PathVariable Long id) {
        orders.cancel(id);
    }

    @RequestMapping(path = "/{id}/status", method = {RequestMethod.PUT, RequestMethod.PATCH})
    public Order status(@PathVariable Long id, @RequestBody String status) {
        return orders.status(id, status);
    }
}
