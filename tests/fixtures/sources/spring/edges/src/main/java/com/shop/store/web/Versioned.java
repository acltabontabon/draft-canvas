package com.shop.store.web;

import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import org.springframework.core.annotation.AliasFor;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** A composed annotation that passes its own argument on as the path. */
@Retention(RetentionPolicy.RUNTIME)
@RestController
@RequestMapping
public @interface Versioned {

    @AliasFor(annotation = RequestMapping.class, attribute = "path")
    String[] value() default {};
}
