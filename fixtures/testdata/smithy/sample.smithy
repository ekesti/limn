$version: "2.0"

namespace example.weather

use aws.protocols#restJson1

metadata suppressions = [
    {
        id: "HttpUriConflict",
        namespace: "example.weather",
    },
]

/// Weather forecast API service
@restJson1
@title("Weather Service")
service Weather {
    version: "2026-01-01"
    resources: [City]
    operations: [GetCurrentTime]
}

resource City {
    identifiers: {
        cityId: CityId
    }
    read: GetCity
    list: ListCities
}

@readonly
@http(method: "GET", uri: "/cities/{cityId}")
operation GetCity {
    input := for City {
        @required
        @httpLabel
        $cityId
    }
    output: GetCityOutput
    errors: [NoSuchResource]
}

@mixin
structure Auditable {
    createdAt: Timestamp
}

structure GetCityOutput with [Auditable] {
    @required
    name: String

    coordinates: CityCoordinates
    active: Boolean = true
    notes: String = """
        Multiline default description
        for a city record.
        """
}

structure CityCoordinates {
    latitude: Float
    longitude: Float
}

@error("client")
@httpError(404)
structure NoSuchResource {
    message: String
}

enum ForecastKind {
    SUNNY = "sunny"
    RAINY = "rainy"
}

intEnum Severity {
    LOW = 1
    HIGH = 2
}

string CityId
timestamp Timestamp
boolean Boolean
float Float
