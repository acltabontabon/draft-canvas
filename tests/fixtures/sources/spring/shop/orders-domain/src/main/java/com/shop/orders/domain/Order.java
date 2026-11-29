package com.shop.orders.domain;

import com.shop.common.Money;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;

/** An entity: what a repository holds, never a part of the application. */
@Entity
public class Order {

    @Id
    private Long id;
    private String customer;
    private String status;

    protected Order() {
    }

    public Order(String customer, Money total) {
        this.customer = customer;
    }

    public Long getId() {
        return id;
    }

    public void setStatus(String status) {
        this.status = status;
    }
}
