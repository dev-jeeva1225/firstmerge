# The API image for Render free (512 MB, 0.1 CPU). Phase 5d load-tests this exact image;
# Phase 6 deploys it. JVM flags follow Prahari's (api/CLAUDE.md), minus its ML models.
FROM eclipse-temurin:21-jdk AS build
WORKDIR /src
COPY .mvn/ .mvn/
COPY mvnw pom.xml ./
RUN chmod +x mvnw && ./mvnw -B -q dependency:go-offline
COPY src/ src/
RUN ./mvnw -B -q package -DskipTests \
    && cp target/firstmerge-api-*.jar app.jar \
    && java -Djarmode=tools -jar app.jar extract --layers --destination /extracted

FROM eclipse-temurin:21-jre
RUN groupadd --system firstmerge && useradd --system --gid firstmerge --home /app firstmerge \
    && apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=firstmerge:firstmerge /extracted/dependencies/ ./
COPY --from=build --chown=firstmerge:firstmerge /extracted/spring-boot-loader/ ./
COPY --from=build --chown=firstmerge:firstmerge /extracted/snapshot-dependencies/ ./
COPY --from=build --chown=firstmerge:firstmerge /extracted/application/ ./
ENV PORT=8080 \
    SPRING_PROFILES_ACTIVE=prod \
    MALLOC_ARENA_MAX=2 \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=45 -XX:+UseG1GC -XX:G1PeriodicGCInterval=30000 -XX:MinHeapFreeRatio=10 -XX:MaxHeapFreeRatio=30 -XX:ParallelGCThreads=1 -XX:ConcGCThreads=1 -XX:MaxMetaspaceSize=160m -XX:ReservedCodeCacheSize=64m -XX:MaxDirectMemorySize=64m -XX:TieredStopAtLevel=1 -Xss512k -XX:+ExitOnOutOfMemoryError -Djdk.virtualThreadScheduler.parallelism=4"
USER firstmerge
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
    CMD curl -fsS "http://localhost:${PORT}/livez" || exit 1
ENTRYPOINT ["java", "-jar", "app.jar"]
