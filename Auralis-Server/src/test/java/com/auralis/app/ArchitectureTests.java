package com.auralis.app;

import com.auralis.app.ai.AiProviderDiscoveryService;
import com.auralis.app.ai.internal.chat.ChatAgentOrchestrator;
import com.auralis.app.ai.OverviewGenerationService;
import com.auralis.app.ai.ingestion.IngestionWorker;
import com.auralis.app.ai.internal.provider.AiProviderRegistry;
import com.auralis.app.ai.internal.provider.EmbeddingProviderRegistry;
import com.auralis.app.ai.AiProviderPort;
import com.auralis.app.ai.EmbeddingProviderPort;
import jakarta.persistence.Entity;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.AnnotatedBeanDefinition;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.core.type.filter.AnnotationTypeFilter;
import org.springframework.core.type.filter.AssignableTypeFilter;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.modulith.core.ApplicationModules;

import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

class ArchitectureTests {
    @Test
    void verifiesApplicationModules() {
        ApplicationModules.of(AuralisApplication.class).verify();
    }

    @Test
    void providerCallingBusinessAdaptersCannotInjectProviderRegistriesOrPorts() {
        List<Class<?>> adapters = List.of(ChatAgentOrchestrator.class, OverviewGenerationService.class,
                AiProviderDiscoveryService.class, IngestionWorker.class);
        List<Class<?>> forbidden = List.of(AiProviderRegistry.class, EmbeddingProviderRegistry.class,
                AiProviderPort.class, EmbeddingProviderPort.class);

        for (Class<?> adapter : adapters) {
            for (var field : adapter.getDeclaredFields()) {
                assertThat(forbidden).as("field %s of %s", field.getName(), adapter.getName())
                        .doesNotContain(field.getType());
            }
            for (var constructor : adapter.getDeclaredConstructors()) {
                for (Class<?> parameterType : constructor.getParameterTypes()) {
                    assertThat(forbidden).as("constructor parameter of %s", adapter.getName())
                            .doesNotContain(parameterType);
                }
            }
        }
    }

    @Test
    void repositoriesDoNotReferenceOtherModulesEntitiesInJpqlQueries() throws ClassNotFoundException {
        String basePackage = "com.auralis.app";
        ClassPathScanningCandidateComponentProvider entityScanner = new ClassPathScanningCandidateComponentProvider(false);
        entityScanner.addIncludeFilter(new AnnotationTypeFilter(Entity.class));

        Map<String, String> entityModuleByName = new HashMap<>();
        for (BeanDefinition candidate : entityScanner.findCandidateComponents(basePackage)) {
            Class<?> entityClass = Class.forName(candidate.getBeanClassName());
            Entity annotation = entityClass.getAnnotation(Entity.class);
            String entityName = annotation != null && !annotation.name().isBlank()
                    ? annotation.name().trim()
                    : entityClass.getSimpleName();
            entityModuleByName.put(entityName, moduleOf(entityClass));
        }
        assertThat(entityModuleByName.size()).isGreaterThanOrEqualTo(20);

        ClassPathScanningCandidateComponentProvider repoScanner = new ClassPathScanningCandidateComponentProvider(false) {
            @Override
            protected boolean isCandidateComponent(AnnotatedBeanDefinition beanDefinition) {
                return beanDefinition.getMetadata().isInterface() && beanDefinition.getMetadata().isIndependent();
            }
        };
        repoScanner.addIncludeFilter(new AssignableTypeFilter(Repository.class));

        int inspectedRepositories = 0;
        for (BeanDefinition candidate : repoScanner.findCandidateComponents(basePackage)) {
            Class<?> repoClass = Class.forName(candidate.getBeanClassName());
            inspectedRepositories++;
            String repoModule = moduleOf(repoClass);
            for (Method method : repoClass.getDeclaredMethods()) {
                Query query = method.getAnnotation(Query.class);
                if (query == null || query.nativeQuery() || query.value().isBlank()) {
                    continue;
                }
                for (Map.Entry<String, String> entry : entityModuleByName.entrySet()) {
                    if (entry.getValue().equals(repoModule)) {
                        continue;
                    }
                    String entityName = entry.getKey();
                    assertThat(Pattern.compile("\\b" + Pattern.quote(entityName) + "\\b").matcher(query.value()).find())
                            .as("Repository %s.%s JPQL query must not reference %s entity %s",
                                    repoClass.getSimpleName(), method.getName(), entry.getValue(), entityName)
                            .isFalse();
                }
            }
        }
        assertThat(inspectedRepositories).isGreaterThanOrEqualTo(20);
    }

    private static String moduleOf(Class<?> type) {
        String pkg = type.getPackageName();
        String prefix = "com.auralis.app.";
        assertThat(pkg).startsWith(prefix);
        String rest = pkg.substring(prefix.length());
        int dot = rest.indexOf('.');
        return dot < 0 ? rest : rest.substring(0, dot);
    }
}
