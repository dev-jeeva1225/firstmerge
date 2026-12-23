package dev.firstmerge.api;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class FirstMergeApplication {

    public static void main(String[] args) {
        var context = SpringApplication.run(FirstMergeApplication.class, args);
        if ("sync".equals(context.getEnvironment().getProperty("firstmerge.job"))) {
            System.exit(SpringApplication.exit(context));
        }
    }
}
