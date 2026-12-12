package com.shop.notify;

import com.shop.extra.ExtraConfig;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Import;

@SpringBootApplication
@Import(ExtraConfig.class)
public class NotifyApplication {
}
