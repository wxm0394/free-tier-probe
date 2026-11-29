import { defineConfig as composer } from "@prisma/composer/config";
import { nodeBuild } from "@prisma/composer/node/control";
import { prismaCloud, prismaState } from "@prisma/composer-prisma-cloud/control";
import { definePrismaConfig } from "prisma/config";

export default definePrismaConfig({
  composer: composer({
    entry: "./module.ts",
    // Region intentionally left out: the Console picks it when the project
    // is created; for CLI deploys set PRISMA_REGION instead.
    extensions: [prismaCloud(), nodeBuild()],
    state: prismaState(),
  }),
});
