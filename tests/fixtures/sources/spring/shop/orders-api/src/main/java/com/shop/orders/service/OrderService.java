package com.shop.orders.service;

import com.shop.common.Money;
import com.shop.orders.domain.Order;
import com.shop.orders.domain.OrderPricing;
import com.shop.orders.domain.OrderRepository;
import com.shop.orders.messaging.OrderEvents;
import com.shop.orders.payments.PaymentGateway;
import java.time.Clock;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class OrderService {

    private static final int MAX_LINES = 50;

    private final OrderRepository repository;
    private final OrderPricing pricing;
    private final PaymentGateway gateway;
    private final OrderEvents events;
    private final ApplicationEventPublisher publisher;
    private final Clock clock;
    private final OrderMapper mapper;

    public List<Order> all() {
        return repository.findAll();
    }

    public Order find(Long id) {
        return repository.findById(id).orElseThrow();
    }

    @Transactional
    public Order place(String customer, List<String> lines) {
        Money total = pricing.total(lines);
        Order order = repository.save(new Order(customer, total));
        gateway.charge(order.getId());
        events.created(order);
        publisher.publishEvent(new OrderPlaced(order.getId()));
        return order;
    }

    @Transactional
    public void cancel(Long id) {
        events.cancelled(find(id));
    }

    public Order status(Long id, String status) {
        Order order = find(id);
        order.setStatus(status);
        return repository.save(order);
    }
}
