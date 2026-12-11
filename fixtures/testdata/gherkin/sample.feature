# Shopping cart checkout feature
@checkout @smoke
Feature: Shopping cart discounts
  Customers receive tiered discounts when ordering multiple items.

  Background:
    Given the store catalog contains:
      | sku      | name        | price |
      | BOOK-001 | Pragmatic   | 42.50 |
      | MUG-002  | Coffee Mug  | 12.00 |

  Rule: Promo codes apply to eligible orders

    @promo @issue-104
    Scenario: Apply a percentage promo code
      Given Alice's cart has 2 items from order #104
      And the promo code "SAVE20" is 'active'
      When the customer submits the payload:
        """json
        {
          "code": "SAVE20",
          "currency": "USD"
        }
        """
      Then the discount should be 17.00
      But free shipping is not applied

    Scenario Outline: Bulk quantity pricing
      Given the cart contains <qty> copies of "<sku>"
      When checkout calculates the total
      * logs the audit receipt
      Then the subtotal should be <total>

      Examples:
        | qty | sku      | total |
        | 1   | MUG-002  | 12.00 |
        | 5   | MUG-002  | 54.00 |
