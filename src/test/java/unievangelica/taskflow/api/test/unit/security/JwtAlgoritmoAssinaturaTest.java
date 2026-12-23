package unievangelica.taskflow.api.test.unit.security;

import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.nimbusds.jose.jwk.source.ImmutableSecret;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.security.oauth2.server.resource.autoconfigure.servlet.OAuth2ResourceServerAutoConfiguration;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.PropertiesLoaderUtils;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.security.web.SecurityFilterChain;

import javax.crypto.spec.SecretKeySpec;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.time.Instant;
import java.util.List;
import java.util.Properties;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * Garante que a API só aceita tokens assinados com chave assimétrica (RS256) publicada no JWKS do
 * Keycloak. Tokens HS256 assinados com segredo compartilhado, como o JWT_SECRET da autenticação
 * própria usada antes da migração para o Keycloak, são recusados.
 *
 * <p>O JwtDecoder é o auto-configurado pelo Spring Boot com as mesmas propriedades do
 * application.properties (jwk-set-uri, issuer-uri e audiences). O JWKS é servido por um servidor
 * HTTP local, sem rede externa nem Keycloak.
 */
public class JwtAlgoritmoAssinaturaTest {

    private static final String ISSUER = "http://localhost:9090/realms/taskflow-realm";
    private static final String PREFIXO = "spring.security.oauth2.resourceserver.jwt.";

    private static HttpServer servidorJwks;
    private static String jwkSetUri;
    private static NimbusJwtEncoder encoderRsa;
    private static RSAPublicKey chavePublica;

    @BeforeAll
    static void subirJwksLocal() throws Exception {
        KeyPairGenerator gerador = KeyPairGenerator.getInstance("RSA");
        gerador.initialize(2048);
        KeyPair par = gerador.generateKeyPair();
        chavePublica = (RSAPublicKey) par.getPublic();
        RSAKey rsa = new RSAKey.Builder(chavePublica)
                .privateKey((RSAPrivateKey) par.getPrivate())
                .keyID("chave-teste")
                .build();
        encoderRsa = new NimbusJwtEncoder(new ImmutableJWKSet<>(new JWKSet(rsa)));

        byte[] jwksPublico = new JWKSet(rsa.toPublicJWK()).toString().getBytes(StandardCharsets.UTF_8);
        servidorJwks = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        servidorJwks.createContext("/certs", troca -> {
            troca.getResponseHeaders().add("Content-Type", "application/json");
            troca.sendResponseHeaders(200, jwksPublico.length);
            troca.getResponseBody().write(jwksPublico);
            troca.close();
        });
        servidorJwks.start();
        jwkSetUri = "http://127.0.0.1:" + servidorJwks.getAddress().getPort() + "/certs";
    }

    @AfterAll
    static void derrubarJwksLocal() {
        servidorJwks.stop(0);
    }

    /** Segurança mínima só para o contexto subir; o que se testa é o JwtDecoder auto-configurado. */
    @Configuration
    @EnableWebSecurity
    static class SegurancaMinima {
        @Bean
        SecurityFilterChain cadeia(HttpSecurity http) throws Exception {
            return http.build();
        }
    }

    private final WebApplicationContextRunner runner = new WebApplicationContextRunner()
            .withUserConfiguration(SegurancaMinima.class)
            .withConfiguration(AutoConfigurations.of(OAuth2ResourceServerAutoConfiguration.class))
            .withPropertyValues(
                    PREFIXO + "issuer-uri=" + ISSUER,
                    PREFIXO + "jwk-set-uri=" + jwkSetUri,
                    PREFIXO + "audiences=taskflow-api");

    private static JwtClaimsSet claimsValidas() {
        return JwtClaimsSet.builder()
                .issuer(ISSUER)
                .subject("sub-teste")
                .claim("aud", List.of("taskflow-api"))
                .issuedAt(Instant.now())
                .expiresAt(Instant.now().plusSeconds(300))
                .build();
    }

    private static String tokenRs256() {
        JwsHeader header = JwsHeader.with(SignatureAlgorithm.RS256).keyId("chave-teste").build();
        return encoderRsa.encode(JwtEncoderParameters.from(header, claimsValidas())).getTokenValue();
    }

    private static String tokenHs256(byte[] segredo) {
        NimbusJwtEncoder encoderHmac = new NimbusJwtEncoder(new ImmutableSecret<>(segredo));
        JwsHeader header = JwsHeader.with(MacAlgorithm.HS256).build();
        return encoderHmac.encode(JwtEncoderParameters.from(header, claimsValidas())).getTokenValue();
    }

    @Test
    @DisplayName("application.properties valida tokens pelo JWKS e não define segredo simétrico de JWT")
    void configuracaoUsaJwksSemSegredoSimetrico() throws Exception {
        Properties props = PropertiesLoaderUtils.loadProperties(new ClassPathResource("application.properties"));

        assertThat(props.getProperty(PREFIXO + "jwk-set-uri")).isNotBlank();
        assertThat(props.stringPropertyNames())
                .noneMatch(nome -> nome.toLowerCase().contains("secret"));
    }

    @Test
    @DisplayName("Token RS256 assinado pela chave publicada no JWKS é aceito (controle)")
    void tokenRs256DoJwksEAceito() {
        runner.run(ctx -> {
            JwtDecoder decoder = ctx.getBean(JwtDecoder.class);
            assertThat(decoder.decode(tokenRs256()).getSubject()).isEqualTo("sub-teste");
        });
    }

    @Test
    @DisplayName("Token HS256 assinado com segredo compartilhado é recusado, mesmo com claims válidas")
    void tokenHs256ComSegredoERecusado() {
        byte[] segredo = new byte[32];
        new SecureRandom().nextBytes(segredo);
        String token = tokenHs256(segredo);

        // Controle: o token é válido para um decoder com segredo simétrico (modelo da autenticação antiga)
        NimbusJwtDecoder decoderComSegredo = NimbusJwtDecoder
                .withSecretKey(new SecretKeySpec(segredo, "HmacSHA256"))
                .macAlgorithm(MacAlgorithm.HS256)
                .build();
        assertThat(decoderComSegredo.decode(token).getSubject()).isEqualTo("sub-teste");

        runner.run(ctx -> {
            JwtDecoder decoder = ctx.getBean(JwtDecoder.class);
            assertThrows(BadJwtException.class, () -> decoder.decode(token));
        });
    }

    @Test
    @DisplayName("Token HS256 assinado com a própria chave pública como segredo é recusado (confusão de algoritmo)")
    void tokenHs256ComChavePublicaERecusado() {
        runner.run(ctx -> {
            JwtDecoder decoder = ctx.getBean(JwtDecoder.class);
            assertThrows(BadJwtException.class, () -> decoder.decode(tokenHs256(chavePublica.getEncoded())));
        });
    }
}
