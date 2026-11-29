package com.shop.common;

/** A value shared by every module: a library class, not a part of any application. */
public record Money(long cents) {

    public static Money of(long units) {
        return new Money(units * 100);
    }
}
