package dev.firstmerge.api.config;

import java.time.Clock;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(FirstMergeProperties.class)
class AppConfig {

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }
}
