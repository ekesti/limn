/* Salesforce Apex service */
public with sharing class AccountService {
    @AuraEnabled(cacheable=true)
    public static List<Account> findActive(Set<Id> ids) {
        // SOQL query
        List<Account> rows = [
            SELECT Id, Name
            FROM Account
            WHERE Id IN :ids AND IsDeleted = false
            ORDER BY Name ASC
            LIMIT 50
        ];
        return rows;
    }

    @IsTest
    static void testFindActive() {
        Decimal total = 42.5d;
        Boolean ok = true;
    }
}
