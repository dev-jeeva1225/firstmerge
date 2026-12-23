package dev.firstmerge.api.github;

import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class SleeperConfig {

    @Bean
    @ConditionalOnMissingBean
    Sleeper sleeper() {
        return Sleeper.REAL;
    }
}
