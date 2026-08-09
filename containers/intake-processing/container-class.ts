import { Container, ContainerProxy } from "@cloudflare/containers";
import { handleIntakeProcessingContainerOutbound } from "../../worker/intake-processing-service";

export { ContainerProxy };

export class IntakeProcessorContainer extends Container {
  defaultPort = 8080;
  requiredPorts = [8080];
  pingEndpoint = "/health";
  sleepAfter = "50m";
  enableInternet = false;
  allowedHosts = ["intake-source.internal", "intake-results.internal"];

  static outboundByHost = {
    "intake-source.internal": handleIntakeProcessingContainerOutbound,
    "intake-results.internal": handleIntakeProcessingContainerOutbound,
  };

  override onError(_error: unknown): never {
    throw new Error("CONTAINER_ERROR");
  }
}
