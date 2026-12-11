* Full-line ABAP comment
REPORT z_demo_report.

CLASS lcl_greeter DEFINITION.
  PUBLIC SECTION.
    METHODS greet
      IMPORTING iv_name TYPE string
      RETURNING VALUE(rv_msg) TYPE string.
ENDCLASS.

CLASS lcl_greeter IMPLEMENTATION.
  METHOD greet.
    " Inline comment
    DATA lv_ok TYPE abap_bool VALUE abap_true.
    IF lv_ok = abap_true.
      rv_msg = |Hello, { iv_name }!|.
    ENDIF.
  ENDMETHOD.
ENDCLASS.

START-OF-SELECTION.
  DATA(lo_greeter) = NEW lcl_greeter( ).
  WRITE lo_greeter->greet( 'ABAP' ).
