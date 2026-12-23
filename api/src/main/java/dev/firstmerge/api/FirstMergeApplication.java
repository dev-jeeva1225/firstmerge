package dev.firstmerge.api;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class FirstMergeApplication {

    public static void main(String[] args) {
        var context = SpringApplication.run(FirstMergeApplication.class, args);
        // Job mode (sync, export): exit when the job is done, even if some library left a
        // non-daemon thread running, so a GitHub Actions step never hangs until its timeout.
        if (context.getEnvironment().getProperty("firstmerge.job") != null) {
            System.exit(SpringApplication.exit(context));
        }
    }
}
