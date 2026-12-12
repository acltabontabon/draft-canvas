package com.shop.payments.charge;

import org.springframework.data.mongodb.repository.MongoRepository;

public interface ChargeRepository extends MongoRepository<Charge, String> {
}
