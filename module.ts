import { appRoot } from "@prisma/composer";
import webService from "./src/service.ts";

export default appRoot("free-tier-probe", ({ provision }) => {
  provision(webService);
});
