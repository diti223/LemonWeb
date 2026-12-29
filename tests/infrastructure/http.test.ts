import { describe, expect, it } from "vitest";
import { parsePublishRecipeRequest } from "../../src/infrastructure/http.ts";
import { makePublishRecipeCommand } from "../support/published-recipe-fixtures.ts";

function publishRequest(relatedRecipes?: unknown): Request {
  return new Request("https://recipes.lemonnutrition.eu/api/recipes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...makePublishRecipeCommand(),
      ...(relatedRecipes === undefined ? {} : { relatedRecipes }),
    }),
  });
}

describe("related recipe publish contract", () => {
  it("keeps the optional field absent for existing clients", async () => {
    const command = await parsePublishRecipeRequest(publishRequest());

    expect(command.relatedRecipes).toBeUndefined();
  });

  it("accepts canonical recipe links and strips private fields", async () => {
    const command = await parsePublishRecipeRequest(publishRequest([
      {
        title: "Tomato Soup",
        url: "https://recipes.lemonnutrition.eu/recipes/tomato-soup-aabbccdd",
        id: "private-recipe-id",
      },
    ]));

    expect(command.relatedRecipes).toEqual([
      {
        title: "Tomato Soup",
        url: "https://recipes.lemonnutrition.eu/recipes/tomato-soup-aabbccdd",
      },
    ]);
  });

  it("rejects more than ten related links", async () => {
    const relatedRecipes = Array.from({ length: 11 }, (_, index) => ({
      title: `Recipe ${index}`,
      url: `https://recipes.lemonnutrition.eu/recipes/recipe-${index}`,
    }));

    await expect(parsePublishRecipeRequest(publishRequest(relatedRecipes))).rejects.toMatchObject({
      status: 400,
    });
  });

  it.each([
    "http://recipes.lemonnutrition.eu/recipes/tomato-soup-aabbccdd",
    "https://other.example/recipes/tomato-soup-aabbccdd",
    "https://recipes.lemonnutrition.eu/recipes/tomato-soup-aabbccdd?next=private",
    "https://recipes.lemonnutrition.eu/recipes/tomato-soup-aabbccdd#section",
    "https://recipes.lemonnutrition.eu/recipes/tomato-soup-aabbccdd/",
    "https://recipes.lemonnutrition.eu:443/recipes/tomato-soup-aabbccdd",
    "https://recipes.lemonnutrition.eu@evil.example/recipes/tomato-soup-aabbccdd",
  ])("rejects non-canonical related URL %s", async (url) => {
    await expect(parsePublishRecipeRequest(publishRequest([{ title: "Tomato Soup", url }]))).rejects.toMatchObject({
      status: 400,
    });
  });
});
